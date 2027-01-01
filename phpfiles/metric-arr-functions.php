<?php
// Shared filename and geometry normalization for legacy saves and queued parts.
// Helper: Convert edition label to filename-safe slug
function slugifyEdition($text)
{
    if (empty($text))
        return '';
    $text = mb_strtolower(trim($text), 'UTF-8');
    // Transliterate common accented chars
    $replacements = [
        'ä' => 'a',
        'à' => 'a',
        'á' => 'a',
        'â' => 'a',
        'ã' => 'a',
        'å' => 'a',
        'é' => 'e',
        'è' => 'e',
        'ê' => 'e',
        'ë' => 'e',
        'í' => 'i',
        'ì' => 'i',
        'î' => 'i',
        'ï' => 'i',
        'ö' => 'o',
        'ò' => 'o',
        'ó' => 'o',
        'ô' => 'o',
        'õ' => 'o',
        'ø' => 'o',
        'ü' => 'u',
        'ù' => 'u',
        'ú' => 'u',
        'û' => 'u',
        'ñ' => 'n',
        'ç' => 'c',
        'ß' => 'ss'
    ];
    $text = strtr($text, $replacements);
    $text = preg_replace('/[^a-z0-9]+/', '_', $text);
    $text = trim($text, '_');
    $text = preg_replace('/_+/', '_', $text);
    return $text;
}

// Helper: Build PDF filename with optional edition label
function buildPdfFilename($pieceId, $instrumentId, $editionLabel = null)
{
    $base = "{$pieceId}-{$instrumentId}";
    if (!empty($editionLabel)) {
        $slug = slugifyEdition($editionLabel);
        return $slug ? "{$base}-{$slug}.pdf" : "{$base}.pdf";
    }
    return "{$base}.pdf";
}

// Canonical score order: lead with Full Score (and other scores), then Woodwinds,
// Brass, Percussion, Harp/Keyboard, Voice, and Strings.
function mwScoreOrderBaseInstrument(string $nameLower, string $partNumberLower): array
{
    if ($nameLower === 'clarinet' && preg_match('/^(?:e[\s-]*flat|eb|piccolo)\b/i', $partNumberLower)) {
        return [1, 50];
    }

    static $exact = [
        // Woodwinds
        'piccolo' => [1, 10],
        'flute' => [1, 20],
        'flutes' => [1, 20],
        'alto flute' => [1, 25],
        'bass flute' => [1, 26],
        'oboe' => [1, 30],
        'oboes' => [1, 30],
        "oboe d'amore" => [1, 35],
        'english horn' => [1, 40],
        'cor anglais' => [1, 40],
        'bass oboe' => [1, 45],
        'heckelphone' => [1, 46],
        'e-flat clarinet' => [1, 50],
        'eb clarinet' => [1, 50],
        'clarinet' => [1, 55],
        'clarinets' => [1, 55],
        'basset horn' => [1, 58],
        'bass clarinet' => [1, 60],
        'contrabass clarinet' => [1, 65],
        'bassoon' => [1, 70],
        'bassoons' => [1, 70],
        'contrabassoon' => [1, 80],
        'saxophone' => [1, 90],
        'soprano saxophone' => [1, 91],
        'alto saxophone' => [1, 92],
        'tenor saxophone' => [1, 93],
        'baritone saxophone' => [1, 94],

        // Brass
        'french horn' => [2, 10],
        'horn' => [2, 10],
        'horns' => [2, 10],
        'wagner tuba' => [2, 15],
        'cornet' => [2, 20],
        'trumpet' => [2, 30],
        'trumpets' => [2, 30],
        'bass trumpet' => [2, 35],
        'trombone' => [2, 40],
        'trombones' => [2, 40],
        'bass trombone' => [2, 50],
        'euphonium' => [2, 55],
        'tenor tuba' => [2, 55],
        'tuba' => [2, 60],

        // Percussion
        'timpani' => [3, 10],
        'percussion' => [3, 20],
        'glockenspiel' => [3, 30],
        'xylophone' => [3, 31],
        'vibraphone' => [3, 32],
        'marimba' => [3, 33],
        'tubular bells' => [3, 34],
        'chimes' => [3, 34],
        'triangle' => [3, 35],
        'snare drum' => [3, 36],
        'cymbals' => [3, 37],
        'bass drum' => [3, 38],
        'tam-tam' => [3, 39],

        // Harp & Keyboard
        'harp' => [4, 10],
        'celeste' => [4, 20],
        'celesta' => [4, 20],
        'piano' => [4, 30],
        'harpsichord' => [4, 40],
        'organ' => [4, 50],

        // Voice
        'soprano' => [5, 10],
        'soprano solo' => [5, 10],
        'mezzo-soprano' => [5, 20],
        'mezzo-soprano solo' => [5, 20],
        'alto' => [5, 30],
        'alto solo' => [5, 30],
        'contralto' => [5, 30],
        'tenor' => [5, 40],
        'tenor solo' => [5, 40],
        'baritone' => [5, 50],
        'baritone solo' => [5, 50],
        'bass/baritone solo' => [5, 50],
        'bass solo' => [5, 60],
        'vocal bass' => [5, 60],
        'chorus' => [5, 70],
        'choir' => [5, 70],

        // Strings
        'violin' => [6, 10],
        'violins' => [6, 10],
        'viola' => [6, 20],
        'violas' => [6, 20],
        'cello' => [6, 30],
        'cellos' => [6, 30],
        'violoncello' => [6, 30],
        'cello/bass' => [6, 35],
        'double bass' => [6, 40],
        'contrabass' => [6, 40],
        'basso continuo' => [6, 50],
        'continuo' => [6, 50],
    ];

    return $exact[$nameLower] ?? [-1, -1];
}

function mwScoreOrderKey(array $part): array
{
    $name = trim((string) ($part['instrument_name'] ?? ''));
    $rawPartNumber = trim((string) ($part['part_number'] ?? ''));
    $partNumber = ($rawPartNumber === '0') ? '' : $rawPartNumber;
    $rawKey = trim((string) ($part['instrument_key'] ?? ''));
    $instrumentKey = ($rawKey === '0') ? '' : $rawKey;
    $edition = trim((string) ($part['edition_label'] ?? ''));
    $group = trim((string) ($part['instrument_group_name'] ?? ''));

    $nameLower = mb_strtolower($name, 'UTF-8');
    $pnLower = mb_strtolower($partNumber, 'UTF-8');
    $groupLower = mb_strtolower($group, 'UTF-8');

    $isManuscript = ($nameLower === 'manuscript') || str_contains($pnLower, 'manuscript');
    $section = 7;
    $instrumentRank = 99;

    // Section 0: Scores always lead, with Full Score first.
    if (str_contains($nameLower, 'full score')) {
        $section = 0;
        $instrumentRank = 0;
    } elseif (str_contains($nameLower, 'chamber music score')) {
        $section = 0;
        $instrumentRank = 10;
    } elseif (str_contains($nameLower, 'choral score') || str_contains($nameLower, 'vocal score')) {
        $section = 0;
        $instrumentRank = 20;
    } elseif ($nameLower === 'manuscript' && str_contains($pnLower, 'score')) {
        $section = 0;
        $instrumentRank = 30;
    } elseif ($groupLower === 'scores' || !empty($part['is_score']) || str_contains($nameLower, 'score')) {
        $section = 0;
        $instrumentRank = 40;
    } else {
        [$matchedSection, $matchedRank] = mwScoreOrderBaseInstrument($nameLower, $pnLower);
        if ($matchedSection < 0 && $nameLower === 'manuscript' && $pnLower !== '') {
            [$matchedSection, $matchedRank] = mwScoreOrderBaseInstrument($pnLower, '');
        }
        if ($matchedSection >= 0) {
            $section = $matchedSection;
            $instrumentRank = $matchedRank;
        } else {
            static $groupFallback = [
                'woodwinds' => 1,
                'brass' => 2,
                'percussion' => 3,
                'keyboard' => 4,
                'voice' => 5,
                'strings' => 6,
            ];
            $section = $groupFallback[$groupLower] ?? 7;
            $instrumentRank = 99;
        }
    }

    // Order variants within an instrument: Solo -> unnumbered/numbered -> named -> manuscript.
    $soloSub = 0;
    if ($isManuscript) {
        $partKind = 3;
    } elseif ($pnLower !== '' && preg_match('/\bsolo\b/i', $pnLower)) {
        $partKind = 0;
        $soloSub = ($pnLower === 'solo') ? 0 : 1;
    } elseif ($pnLower === '' || preg_match('/^\d/', $pnLower)) {
        $partKind = 1;
    } else {
        $partKind = 2;
    }

    return [
        'section' => $section,
        'instrumentRank' => $instrumentRank,
        'name' => $nameLower,
        'partKind' => $partKind,
        'soloSub' => $soloSub,
        'partNumber' => $pnLower,
        'instrumentKey' => mb_strtolower($instrumentKey, 'UTF-8'),
        'hasEdition' => $edition === '' ? 0 : 1,
        'edition' => mb_strtolower($edition, 'UTF-8'),
        'metricArrId' => (int) ($part['metric_arr_id'] ?? 0),
        'instrumentId' => (int) ($part['instrument_id'] ?? $part['part_id'] ?? 0),
    ];
}

function mwOrderPartsInScoreOrder(array $parts): array
{
    if (count($parts) < 2) {
        return array_values($parts);
    }
    $indexed = [];
    foreach (array_values($parts) as $index => $part) {
        $indexed[] = ['index' => $index, 'part' => $part, 'key' => mwScoreOrderKey($part)];
    }
    usort($indexed, static function (array $a, array $b): int {
        $ka = $a['key'];
        $kb = $b['key'];
        return ($ka['section'] <=> $kb['section'])
            ?: ($ka['instrumentRank'] <=> $kb['instrumentRank'])
            ?: ($ka['instrumentRank'] === 99 ? strnatcasecmp($ka['name'], $kb['name']) : 0)
            ?: ($ka['partKind'] <=> $kb['partKind'])
            ?: ($ka['soloSub'] <=> $kb['soloSub'])
            ?: strnatcasecmp($ka['partNumber'], $kb['partNumber'])
            ?: strnatcasecmp($ka['instrumentKey'], $kb['instrumentKey'])
            ?: ($ka['hasEdition'] <=> $kb['hasEdition'])
            ?: strnatcasecmp($ka['edition'], $kb['edition'])
            ?: ($ka['metricArrId'] <=> $kb['metricArrId'])
            ?: ($ka['instrumentId'] <=> $kb['instrumentId'])
            ?: ($a['index'] <=> $b['index']);
    });
    return array_column($indexed, 'part');
}

// Legacy alias kept for compatibility; delegates to full canonical score order.
function mwOrderStringParts(array $parts, ?int $soloInstrumentId = null): array
{
    return mwOrderPartsInScoreOrder($parts);
}

// --- Metric data scaling ---
function processMetricData($jsonData)
{
    $data = json_decode($jsonData);
    if (json_last_error() !== JSON_ERROR_NONE) {
        throw new Exception('Invalid JSON data: ' . json_last_error_msg());
    }
    if (!isset($data[0]) || !is_numeric($data[0])) {
        throw new Exception('First entry is not a valid number.');
    }
    $originalFirstEntryValue = floatval($data[0]);
    if ($originalFirstEntryValue == 0) {
        throw new Exception('First entry value is zero, cannot scale.');
    }
    $scaleFactor = 1000 / $originalFirstEntryValue;
    $data[0] = 1000;
    for ($i = 1; $i < count($data); $i++) {
        if (is_object($data[$i])) {
            if (property_exists($data[$i], 'reviewSignals')) {
                unset($data[$i]->reviewSignals);
            }
            if (property_exists($data[$i], 'reviewHardCases')) {
                unset($data[$i]->reviewHardCases);
            }
        }
        $data[$i] = scaleValues($data[$i], $scaleFactor);
    }
    return json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
}

function scaleValues($item, $scaleFactor)
{
    if (is_array($item)) {
        foreach ($item as $key => $value) {
            $item[$key] = scaleValues($value, $scaleFactor);
        }
        return $item;
    } elseif (is_object($item)) {
        // Keep the compact top/bottom staff representation. The recursive
        // numeric branch below scales every coordinate exactly once, including
        // cs, xs, slope endpoints and signed barlines.
        if (property_exists($item, 'cs') && is_array($item->cs) && count($item->cs) > 1) {
            $item->cs = [$item->cs[0], end($item->cs)];
        }
        foreach ($item as $key => $value) {
            // Part reading-order indices and schema version are not coordinates.
            if ($key === 'partJumps' || $key === 'cnnTraining' || $key === 'cnnCorrections') {
                continue;
            }
            $item->$key = scaleValues($value, $scaleFactor);
        }
        return $item;
    } elseif (is_numeric($item)) {
        return round($item * $scaleFactor, 1);
    }
    return $item;
}

