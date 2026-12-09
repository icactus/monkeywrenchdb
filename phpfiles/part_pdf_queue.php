<?php
require_once __DIR__ . '/metric-arr-functions.php';

class MwPdfQueueDuplicate extends RuntimeException {
    public array $duplicate;
    public function __construct(string $name, array $duplicate) {
        parent::__construct($name . ' is already uploaded.');
        $this->duplicate = $duplicate;
    }
}

function mwPdfQueueRoot(): string {
    $root = defined('MW_PDF_QUEUE_DIRECTORY') ? MW_PDF_QUEUE_DIRECTORY : dirname(realpath($_SERVER['DOCUMENT_ROOT'])) . '/part-pdf-queue';
    if (!is_dir($root) && !mkdir($root, 0700, true) && !is_dir($root)) throw new RuntimeException('Could not create the PDF queue.');
    return $root;
}
function mwPdfQueueCanUpload(array $user): bool {
    return $user['role'] === 'admin' && (int) $user['id'] === (defined('MW_SUPER_ADMIN_USER_ID') ? MW_SUPER_ADMIN_USER_ID : 1);
}
function mwPdfQueueHdName(array $item): string {
    return !empty($item['fix_skew']) ? 'deskewed.pdf' : 'hd.pdf';
}
function mwPdfQueueCleanupFiles(string $folder): void {
    $paths = array_map(fn($file) => $folder . '/' . $file, ['hd.pdf', 'deskewed.pdf', 'optimized.pdf', 'draft.json', 'barline-result.json', 'barline-checkpoint.json']);
    foreach (['.mw-deskew-*.pdf', '.mw-pdf-*.pdf', '.barlines-*', 'draft.before-scan-*.json'] as $pattern) $paths = array_merge($paths, glob($folder . '/' . $pattern));
    foreach ($paths as $path) if (is_file($path)) unlink($path);
}
function mwPdfQueueFolder(string $root, string $id): string {
    if (!preg_match('/^[a-f0-9]{32}$/D', $id)) throw new InvalidArgumentException('Invalid queued PDF.');
    $path = $root . '/' . $id;
    if (!is_file($path . '/item.json')) throw new InvalidArgumentException('Queued PDF not found.');
    return $path;
}
function mwPdfQueueWrite(string $path, array $data): void {
    $temp = $path . '.tmp-' . bin2hex(random_bytes(5));
    if (file_put_contents($temp, json_encode($data, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)) === false) throw new RuntimeException('Could not save PDF queue progress.');
    chmod($temp, 0600);
    if (!rename($temp, $path)) { unlink($temp); throw new RuntimeException('Could not save PDF queue progress.'); }
}
function mwPdfQueueLocked(string $root, string $id, callable $action) {
    $folder = mwPdfQueueFolder($root, $id);
    $lock = fopen($folder . '/.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX)) throw new RuntimeException('Could not lock the queued PDF.');
    try {
        $item = json_decode(file_get_contents($folder . '/item.json'), true, 512, JSON_THROW_ON_ERROR);
        return $action($item, $folder);
    } finally { flock($lock, LOCK_UN); fclose($lock); }
}
function mwPdfQueueDetails(mysqli $db, array $input): array {
    $piece = filter_var($input['piece_id'] ?? '', FILTER_VALIDATE_INT);
    $part = filter_var($input['instrument_id'] ?? '', FILTER_VALIDATE_INT);
    $privateTutorial = false; $skipBarlines = false;
    foreach ([['pieces', 'piece_id', $piece], ['instruments', 'instrument_id', $part]] as [$table, $column, $id]) {
        if (!$id || $id < 1) throw new InvalidArgumentException('Choose a piece and instrument.');
        $select = $table === 'pieces' ? "$column, piece_name" : "$column, instrument_name";
        $stmt = $db->prepare("SELECT $select FROM $table WHERE $column = ?");
        $stmt->bind_param('i', $id); $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc();
        if (!$row) throw new InvalidArgumentException('The selected piece or instrument does not exist.');
        if ($table === 'pieces') $privateTutorial = strcasecmp($row['piece_name'], 'bachsuite1-tutorial') === 0;
        else $skipBarlines = in_array($part, [39,48,50,81,82,83,84,85,88,89,90,91], true) || preg_match('/piano|score|opera/i', $row['instrument_name']);
    }
    $edition = trim((string) ($input['edition_label'] ?? ''));
    if (mb_strlen($edition) > 100) throw new InvalidArgumentException('Edition must be 100 characters or fewer.');
    $details = ['piece_id' => $piece, 'instrument_id' => $part, 'edition_label' => $edition ?: null];
    if ($privateTutorial) $details['private_tutorial'] = true;
    $details['skip_barline_detection'] = (bool)$skipBarlines;
    return $details;
}
function mwPdfQueueValidateCombined(bool $combined, array $details): void {
    if ($combined && !in_array($details['instrument_id'], [4, 5], true)) {
        throw new InvalidArgumentException('Combined cello/bass part is available only for cello or bass.');
    }
}
function mwPdfQueueCreate(string $root, array $user, array $input, mysqli $db): array {
    if (!mwPdfQueueCanUpload($user)) throw new DomainException('Only the super admin can upload PDFs.');
    $name = (string) ($input['name'] ?? ''); $size = (int) ($input['size'] ?? 0);
    if (!preg_match('/\.pdf$/i', $name) || strlen($name) > 255 || preg_match('/[\x00-\x1f\/\\\\]/', $name) || $size < 5 || $size > 300 * 1024 * 1024) throw new InvalidArgumentException('Choose a PDF no larger than 300 MB.');
    $details = mwPdfQueueDetails($db, $input);
    $fixSkew = filter_var($input['fix_skew'] ?? '0', FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
    if ($fixSkew === null) throw new InvalidArgumentException('Invalid Fix skew option.');
    $combined = filter_var($input['combined_cello_bass'] ?? '0', FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
    if ($combined === null) throw new InvalidArgumentException('Invalid Combined cello/bass part option.');
    mwPdfQueueValidateCombined($combined, $details);
    if ($combined) mwPdfQueueDetails($db, array_replace($details, ['instrument_id' => $details['instrument_id'] === 4 ? 5 : 4]));
    $token = (string) ($input['upload_token'] ?? '');
    if ($token !== '' && !preg_match('/^[a-f0-9]{32}$/D', $token)) throw new InvalidArgumentException('Invalid upload token.');
    $id = $token ?: bin2hex(random_bytes(16)); $folder = $root . '/' . $id;
    $lock = fopen($root . '/.create.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX)) throw new RuntimeException('Could not start the upload.');
    try {
        // A response can be lost after creation. Repeating the same request must
        // return its original upload rather than create an orphaned duplicate.
        if (is_file($folder . '/item.json')) {
            $item = json_decode(file_get_contents($folder . '/item.json'), true, 512, JSON_THROW_ON_ERROR);
            if ((int) $item['owner_id'] !== (int) $user['id'] || $item['name'] !== $name || $item['original_bytes'] !== $size ||
                $item['piece_id'] !== $details['piece_id'] || $item['instrument_id'] !== $details['instrument_id'] || $item['edition_label'] !== $details['edition_label'] ||
                (bool) ($item['fix_skew'] ?? false) !== $fixSkew || (bool) ($item['combined_cello_bass'] ?? false) !== $combined) {
                throw new InvalidArgumentException('This upload token belongs to another file.');
            }
            return $item;
        }
        $duplicates = [];
        foreach (glob($root . '/*/item.json') as $path) {
            $existing = json_decode(file_get_contents($path), true, 512, JSON_THROW_ON_ERROR);
            if (in_array($existing['status'], ['uploading', 'queued', 'processing', 'ready', 'error'], true) && strcasecmp($existing['name'], $name) === 0) {
                $duplicates[] = ['id' => $existing['id'], 'revision' => $existing['draft_revision'] ?? 0];
            }
        }
        if ($duplicates) {
            $approval = hash('sha256', json_encode($duplicates, JSON_THROW_ON_ERROR));
            if (!hash_equals($approval, (string) ($input['overwrite_token'] ?? ''))) {
                throw new MwPdfQueueDuplicate($name, ['name' => $name, 'count' => count($duplicates), 'token' => $approval]);
            }
        }
        if (!mkdir($folder, 0700)) throw new RuntimeException('Could not create the queued PDF.');
        $item = $details + ['id' => $id, 'name' => $name, 'original_bytes' => $size, 'received' => 0,
            'owner_id' => (int) $user['id'], 'created_at' => gmdate('c'), 'status' => 'uploading', 'fix_skew' => $fixSkew,
            'combined_cello_bass' => $combined,
            'cnn_training_annotations' => ($input['cnn_training_annotations'] ?? null) === '1'];
        if ($duplicates) $item['replaces'] = array_column($duplicates, 'id');
        mwPdfQueueWrite($folder . '/item.json', $item);
        return $item;
    } finally { flock($lock, LOCK_UN); fclose($lock); }
}
function mwPdfQueueChunk(array $item, string $folder, int $offset, string $chunk): array {
    if ($item['status'] === 'superseded') throw new InvalidArgumentException('This upload was overwritten. Open its replacement from the queue.');
    if ($item['status'] !== 'uploading') throw new InvalidArgumentException('This PDF has already been uploaded.');
    $length = strlen($chunk);
    if (!$length || $length > 1024 * 1024 || $offset < 0 || $offset + $length > $item['original_bytes']) throw new InvalidArgumentException('Invalid PDF upload chunk.');
    if ($offset === 0 && strpos(substr($chunk, 0, 1024), '%PDF-') === false) throw new InvalidArgumentException('The selected file is not a PDF.');
    $file = fopen($folder . '/hd.pdf', 'c+b');
    try {
        fseek($file, 0, SEEK_END); $received = ftell($file);
        if ($offset < $received) {
            fseek($file, $offset);
            if ($offset + $length > $received || fread($file, $length) !== $chunk) throw new InvalidArgumentException('Upload retry does not match the saved PDF.');
        } elseif ($offset === $received) {
            if (fwrite($file, $chunk) !== $length) throw new RuntimeException('The server could not save this PDF chunk.');
            fflush($file); $received += $length;
        } else throw new InvalidArgumentException('Upload is out of order. Retry the previous chunk.');
    } finally { fclose($file); }
    $item['received'] = $received;
    if ($offset === 0) $item['prefix_sha256'] = hash('sha256', substr($chunk, 0, 65536));
    mwPdfQueueWrite($folder . '/item.json', $item);
    return $item;
}
function mwPdfQueueWorkerPath(): string {
    $local = dirname(__DIR__) . '/scripts/process-pdf-queue.py';
    return defined('MW_PDF_QUEUE_WORKER') ? MW_PDF_QUEUE_WORKER : (is_file($local) ? $local : dirname(__DIR__) . '/pdf-queue-tools/process-pdf-queue.py');
}
function mwPdfQueueCanScan(): bool {
    $directory = dirname(mwPdfQueueWorkerPath());
    $enabled = defined('MW_PDF_QUEUE_SCAN_ENABLED') ? MW_PDF_QUEUE_SCAN_ENABLED : is_file($directory . '/.barline-worker-enabled');
    return $enabled && is_file($directory . '/scan-pdf-barlines.py') && is_file($directory . '/barline-worker-runner.js');
}
function mwPdfQueueScanSettings(array $input, array $current = []): array {
    $provided = isset($input['settings']) ? json_decode($input['settings'], true, 16, JSON_THROW_ON_ERROR) : [];
    if (!is_array($provided)) throw new InvalidArgumentException('Invalid detection settings.');
    $settings = array_replace(['width'=>2000,'drmpl'=>0.4,'drmpl2'=>0.1,'eerst'=>0,'skipn'=>0,'seln'=>0,'sysprf'=>0,
                              'zwgrens'=>0.7,'voorna'=>0.9,'mtdrmpl'=>0.8,'dx'=>5], $current, $provided);
    $bounds = ['width'=>[500,3000], 'drmpl'=>[0.1,1], 'drmpl2'=>[0,4], 'eerst'=>[0,1], 'skipn'=>[0,500], 'seln'=>[0,1000], 'sysprf'=>[0,1],
               'zwgrens'=>[0,1], 'voorna'=>[0,1], 'mtdrmpl'=>[0,1], 'dx'=>[1,30]];
    foreach ($settings as $key => &$value) {
        if (!isset($bounds[$key]) || !is_numeric($value) || !is_finite((float)$value) || $value < $bounds[$key][0] || $value > $bounds[$key][1]) throw new InvalidArgumentException('Invalid detection setting: ' . $key);
        $fractional = in_array($key, ['drmpl','drmpl2','zwgrens','voorna','mtdrmpl'], true);
        if (!$fractional && (float)$value !== (float)(int)$value) throw new InvalidArgumentException('Invalid detection setting: ' . $key);
        $value = $fractional ? (float)$value : (int)$value;
    }
    return $settings;
}
function mwPdfQueueRequestScan(array $item, string $folder, array $input): array {
    if (!mwPdfQueueCanScan()) throw new InvalidArgumentException('Background scanning is not available yet.');
    if (in_array($item['status'], ['queued','processing'], true) && !empty($item['scan_only'])) return $item;
    if ($item['status'] !== 'ready') throw new InvalidArgumentException('Wait for PDF preparation to finish.');
    if ((int)($input['revision'] ?? 0) !== ($item['draft_revision'] ?? 0)) throw new InvalidArgumentException('Reload the saved queue work before starting another scan.');
    if (!empty($item['skip_barline_detection']) || in_array((int)$item['instrument_id'], [39,48,50,81,82,83,84,85,88,89,90,91], true)) return $item;
    $draft = is_file($folder . '/draft.json') ? json_decode(file_get_contents($folder . '/draft.json'), true) : null;
    if (empty($input['force']) && $draft) {
        $preparation = $draft['barline_preparation'] ?? '';
        if (in_array($preparation, ['complete','excluded'], true)) return $item;
        if (!in_array($preparation, ['pending','failed'], true)) {
            foreach (array_slice($draft['metrics'] ?? [], 1) as $page) foreach ($page['cxs'] ?? [] as $system) {
                if (count($system['csl'] ?? []) >= 2 && count($system['csr'] ?? []) >= 2) return $item;
            }
        }
    }
    if (!is_file($folder . '/optimized.pdf')) throw new InvalidArgumentException('The prepared PDF is missing. Retry its upload.');
    $settings = mwPdfQueueScanSettings($input, $item['scan_settings'] ?? []);
    $item = array_replace($item, ['status'=>'queued', 'stage'=>'barlines', 'scan_only'=>true, 'progress'=>0, 'error'=>null, 'scan_settings'=>$settings]);
    mwPdfQueueWrite($folder . '/item.json', $item);
    return $item;
}
function mwPdfQueueKick(string $root): void {
    $lock = fopen($root . '/.processor.lock', 'c');
    if (!$lock) return;
    if (!flock($lock, LOCK_EX | LOCK_NB)) { fclose($lock); return; }
    flock($lock, LOCK_UN); fclose($lock);
    $python = defined('MW_PDF_QUEUE_PYTHON') ? MW_PDF_QUEUE_PYTHON : dirname(__DIR__) . '/.local/share/mw-pdf-compressor/venv/bin/python';
    $worker = mwPdfQueueWorkerPath();
    if (!is_executable($python) || !is_file($worker)) throw new RuntimeException('The PDF compressor needs its server setup completed.');
    $scan = ' --webroot ' . escapeshellarg(rtrim($_SERVER['DOCUMENT_ROOT'], '/'));
    if (mwPdfQueueCanScan()) $scan .= ' --scan-barlines';
    $command = 'nohup nice -n 10 ' . escapeshellarg($python) . ' ' . escapeshellarg($worker) . ' ' . escapeshellarg($root) . $scan . ' >> ' . escapeshellarg($root . '/processor.log') . ' 2>&1 < /dev/null &';
    exec($command);
}
function mwPdfQueueMetrics(array $metrics, int $pages, bool $complete = true): string {
    if (($complete ? count($metrics) !== $pages + 1 : (count($metrics) < 2 || count($metrics) > $pages + 1)) || !is_numeric($metrics[0] ?? null) || $metrics[0] <= 0) throw new InvalidArgumentException('Wait for every PDF page to finish loading before saving.');
    foreach (array_slice($metrics, 1) as $page) {
        if (!$complete && $page === null) continue;
        if (!is_array($page) || !is_array($page['cxs'] ?? null) || !is_array($page['bxs'] ?? null) || count($page['cxs']) !== count($page['bxs'])) throw new InvalidArgumentException('Page geometry is incomplete.');
        foreach ($page['cxs'] as $index => $staff) {
            $bars = $page['bxs'][$index];
            if (!is_array($staff['cs'] ?? null) || !$staff['cs'] || !isset($staff['xs']['x1'], $staff['xs']['x2']) || $staff['xs']['x1'] >= $staff['xs']['x2'] || !is_array($bars) || count($bars) < 2) throw new InvalidArgumentException('Review the staff boundaries before saving.');
            foreach (array_merge($staff['cs'], $staff['csl'] ?? [], $staff['csr'] ?? [], [$staff['xs']['x1'], $staff['xs']['x2']]) as $coordinate) {
                if (!is_numeric($coordinate) || !is_finite((float) $coordinate)) throw new InvalidArgumentException('Staff coordinates are incomplete.');
            }
            $previous = -1;
            foreach ($bars as $bar) {
                if (!is_numeric($bar) || !is_finite((float) $bar) || abs($bar) < $previous) throw new InvalidArgumentException('Review the barline order before saving.');
                $previous = abs($bar);
            }
        }
    }
    return processMetricData(json_encode($metrics, JSON_THROW_ON_ERROR));
}
function mwPdfQueueCopyExclusive(string $source, string $destination): void {
    $stream = @fopen($destination, 'xb');
    if (!$stream) throw new DomainException('A PDF with this piece, part and edition already exists. Choose a different edition.');
    $input = fopen($source, 'rb');
    try {
        if (stream_copy_to_stream($input, $stream) !== filesize($source)) throw new RuntimeException('Could not copy the queued PDF.');
    } catch (Throwable $error) { fclose($stream); fclose($input); unlink($destination); throw $error; }
    fclose($stream); fclose($input);
}
function mwPdfQueueSanitizeHardCases(array $raw, int $pages): array {
    $events = [];
    foreach ($raw as $event) {
        if (!is_array($event)) continue;
        $page = $event['page'] ?? null;
        $x = $event['x'] ?? null;
        $y = $event['y'] ?? null;
        $label = $event['label'] ?? null;
        if (!is_int($page) || $page < 1 || $page > $pages) continue;
        if ((!is_int($x) && !is_float($x)) || !is_finite((float) $x) || $x < 0 || $x > 1000) continue;
        if ((!is_int($y) && !is_float($y)) || !is_finite((float) $y) || $y < 0) continue;
        if ($label !== 0 && $label !== 1) continue;
        $rx = round((float) $x, 1);
        $ry = round((float) $y, 1);
        $events[$page . ':' . $rx . ':' . $ry] = ['page' => $page, 'x' => $rx, 'y' => $ry, 'label' => $label];
    }
    return array_values($events);
}
function mwPdfQueuePublish(array $item, string $folder, mysqli $db, string $webroot, array $input): array {
    if ($item['status'] === 'completed') { mwPdfQueueCleanupFiles($folder); return $item; }
    if ($item['status'] !== 'ready') throw new InvalidArgumentException('This PDF is not ready to submit.');
    if ((int) ($input['revision'] ?? 0) !== ($item['draft_revision'] ?? 0)) throw new InvalidArgumentException('This draft changed in another tab. Reload saved work before publishing.');
    $details = mwPdfQueueDetails($db, $input);
    if (!empty($item['private_tutorial']) && empty($details['private_tutorial'])) {
        throw new InvalidArgumentException('Keep this PDF assigned to bachsuite1-tutorial so it stays outside the library.');
    }
    mwPdfQueueValidateCombined(!empty($item['combined_cello_bass']), $details);
    $metrics = json_decode($input['metrics'] ?? '', true, 512, JSON_THROW_ON_ERROR);
    if (!is_array($metrics)) throw new InvalidArgumentException('Missing reviewed page geometry.');
    if (is_array($metrics[1] ?? null)) {
        $reviewHardCases = is_array($metrics[1]['reviewHardCases'] ?? null) ? $metrics[1]['reviewHardCases'] : [];
        unset($metrics[1]['cnnTraining'], $metrics[1]['cnnCorrections'], $metrics[1]['reviewHardCases']);
        // Older drafts may already contain unmarked rest splits. A newly
        // uploaded part enters the corpus only when its final review is submitted.
        if (!empty($item['cnn_training_annotations']) && empty($details['skip_barline_detection']) &&
            empty($details['private_tutorial']) && ($input['barline_preparation'] ?? null) === 'complete' &&
            preg_match('/^[a-f0-9]{64}$/D', $item['optimized_sha256'] ?? '')) {
            $metrics[1]['cnnTraining'] = ['pdfSha256' => $item['optimized_sha256'], 'renderWidth' => (int) ($metrics[0] ?? 0)];
            $hardCaseEvents = mwPdfQueueSanitizeHardCases($reviewHardCases, (int) $item['pages']);
            if ($hardCaseEvents) {
                $metrics[1]['cnnCorrections'] = ['pdfSha256' => $item['optimized_sha256'], 'events' => $hardCaseEvents];
            }
        }
    }
    $normalized = mwPdfQueueMetrics($metrics, $item['pages']);
    // A stable order lets combined saves share locks with ordinary single-part
    // saves without two simultaneous combined submissions locking each other.
    $partIds = !empty($item['combined_cello_bass']) ? [4, 5] : [$details['instrument_id']];
    $targets = []; $locks = []; $created = []; $committed = false; $transaction = false;
    try {
        foreach ($partIds as $partId) {
            mwPdfQueueDetails($db, array_replace($details, ['instrument_id' => $partId]));
            $filename = buildPdfFilename($details['piece_id'], $partId, $details['edition_label']);
            $lockName = 'mw_pdf_' . substr(hash('sha256', $filename), 0, 40);
            $lock = $db->prepare('SELECT GET_LOCK(?, 10)'); $lock->bind_param('s', $lockName); $lock->execute();
            if ((int) $lock->get_result()->fetch_row()[0] !== 1) throw new RuntimeException('Another save is using this part. Retry in a moment.');
            $locks[] = $lockName;
            $targets[] = ['instrument_id' => $partId, 'pdf_file' => $filename];
        }
        $db->begin_transaction();
        $transaction = true;
        // Check both destinations before creating either. An existing identical
        // result is accepted after a lost successful response or metadata write.
        foreach ($targets as &$target) {
            $stmt = $db->prepare('SELECT metric_arr_id, metric_arr_data FROM metric_arr WHERE piece_id = ? AND instrument_id = ? AND (edition_label = ? OR (edition_label IS NULL AND ? IS NULL)) LIMIT 1');
            $stmt->bind_param('iiss', $details['piece_id'], $target['instrument_id'], $details['edition_label'], $details['edition_label']); $stmt->execute();
            $existing = $stmt->get_result()->fetch_assoc();
            if ($existing) {
                $same = $existing['metric_arr_data'] === $normalized;
                foreach (['pdfs' => 'optimized_sha256', 'hd-pdfs' => 'original_sha256'] as $directory => $hash) {
                    $path = $webroot . '/' . $directory . '/' . $target['pdf_file'];
                    $same = $same && is_file($path) && hash_file('sha256', $path) === ($item[$hash] ?? '');
                }
                if (!$same) throw new DomainException('This part and edition is already in the library. Choose a new edition to add this PDF.');
                $target['metric_arr_id'] = (int) $existing['metric_arr_id'];
            } else {
                foreach (['pdfs', 'hd-pdfs'] as $directory) {
                    if (file_exists($webroot . '/' . $directory . '/' . $target['pdf_file'])) throw new DomainException('A PDF with this piece, part and edition already exists. Choose a different edition.');
                }
            }
        }
        unset($target);
        $version = max(1, (int) ($input['measures_version'] ?? 1));
        $primary = null;
        foreach ($targets as &$target) {
            if (!isset($target['metric_arr_id'])) {
                foreach (['pdfs' => 'optimized.pdf', 'hd-pdfs' => mwPdfQueueHdName($item)] as $directory => $source) {
                    $path = $webroot . '/' . $directory;
                    if (!is_dir($path) && !mkdir($path, 0755, true)) throw new RuntimeException('Could not create the PDF library folder.');
                    $destination = $path . '/' . $target['pdf_file'];
                    mwPdfQueueCopyExclusive($folder . '/' . $source, $destination); $created[] = $destination;
                }
                $stmt = $db->prepare('INSERT INTO metric_arr (piece_id, instrument_id, measures_version, metric_arr_data, edition_label) VALUES (?, ?, ?, ?, ?)');
                $stmt->bind_param('iiiss', $details['piece_id'], $target['instrument_id'], $version, $normalized, $details['edition_label']); $stmt->execute();
                $target['metric_arr_id'] = (int) $db->insert_id;
                $directory = $webroot . '/data/metrics';
                if (!is_dir($directory) && !mkdir($directory, 0755, true)) throw new RuntimeException('Could not create the metrics folder.');
                $path = $directory . '/' . $target['metric_arr_id'] . '.json';
                $stream = @fopen($path, 'xb');
                if (!$stream) throw new RuntimeException('Could not create static part geometry.');
                $created[] = $path;
                $written = fwrite($stream, $normalized); fclose($stream);
                if ($written !== strlen($normalized)) throw new RuntimeException('Could not save static part geometry.');
            }
            if ($target['instrument_id'] === $details['instrument_id']) $primary = $target;
        }
        unset($target);
        $db->commit(); $committed = true;
        $item = array_replace($item, $details, $primary, ['status' => 'completed', 'published_parts' => $targets,
            'cnn_training_available' => isset($metrics[1]['cnnTraining'])]);
        mwPdfQueueWrite($folder . '/item.json', $item);
        // Canonical library copies are complete; release temporary queue storage.
        mwPdfQueueCleanupFiles($folder);
        return $item;
    } catch (Throwable $error) {
        if (!$committed) {
            if ($transaction) $db->rollback();
            foreach ($created as $path) if (is_file($path)) unlink($path);
        }
        throw $error;
    } finally {
        foreach (array_reverse($locks) as $lockName) {
            $release = $db->prepare('SELECT RELEASE_LOCK(?)'); $release->bind_param('s', $lockName); $release->execute();
            $release->get_result()->free(); $release->close();
        }
    }
}
