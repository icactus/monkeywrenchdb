import itertools
import numpy as np


def get_system_endpoint_lines(system):
    csl = system.get("csl")
    csr = system.get("csr")
    if isinstance(csl, list) and isinstance(csr, list) and len(csl) >= 2 and len(csl) == len(csr):
        try:
            left = [float(v) for v in csl]
            right = [float(v) for v in csr]
            return left, right
        except (TypeError, ValueError):
            return None, None
    return None, None

def get_system_seed_lines(system):
    left, right = get_system_endpoint_lines(system)
    if left and right:
        return [(left[idx] + right[idx]) / 2.0 for idx in range(len(left))]
    raw_cs = system.get("cs", [])
    try:
        return [float(v) for v in raw_cs]
    except (TypeError, ValueError):
        return []

def build_effective_traced_lines(system, staff_5, pixel_data, stride, image_width):
    left, right = get_system_endpoint_lines(system)
    xs = system.get("xs", {})
    if left and right and len(left) == 5 and "x1" in xs and "x2" in xs:
        x1 = float(xs["x1"])
        x2 = float(xs["x2"])
        denom = x2 - x1
        traced_lines = []
        for line_idx in range(5):
            line_y = np.zeros(image_width)
            for px in range(image_width):
                t = ((px - x1) / denom) if abs(denom) > 1e-6 else 0.0
                t = max(0.0, min(1.0, t))
                line_y[px] = left[line_idx] + t * (right[line_idx] - left[line_idx])
            traced_lines.append(line_y)
        return traced_lines
    return trace_staff_lines(staff_5, pixel_data, stride, image_width)

def normalize_staff_lines(raw_cs, pixel_data, stride, image_width):
    """Normalize a cs array to extract the best 5 staff lines and compute spatium.
    Uses a combinatorial approach to find the 5 lines with the most uniform spacing
    and the highest actual pixel blackness.
    """
    cs = sorted(raw_cs)
    n = len(cs)

    def expand_sparse_staff_lines(lines):
        if len(lines) < 2:
            return None, 0, 0, 0, False

        top_y = float(lines[0])
        bot_y = float(lines[-1])
        span = bot_y - top_y
        if span <= 0:
            return None, 0, 0, 0, False

        base_gap = span / 4.0
        if base_gap < 4 or base_gap > 40:
            return None, 0, 0, 0, False

        anchors = {0: top_y, 4: bot_y}
        for y in lines[1:-1]:
            slot = int(round(((y - top_y) / span) * 4))
            slot = min(3, max(1, slot))
            anchors[slot] = float(y)

        filled = []
        for idx in range(5):
            if idx in anchors:
                filled.append(anchors[idx])
                continue

            prev_idx = max(k for k in anchors if k < idx)
            next_idx = min(k for k in anchors if k > idx)
            prev_y = anchors[prev_idx]
            next_y = anchors[next_idx]
            interp = prev_y + ((next_y - prev_y) * (idx - prev_idx) / (next_idx - prev_idx))
            filled.append(interp)

        return filled, base_gap, filled[0], filled[4], True
    
    if n < 5:
        return expand_sparse_staff_lines(cs)
        
    score_cache = {}
    def score_y(y):
        y_int = int(round(y))
        if y_int in score_cache:
            return score_cache[y_int]
            
        black_count = 0
        samples = 0
        for x in range(0, image_width, 5):
            samples += 1
            max_black = 0
            for dy in range(-1, 2):
                sy = y_int + dy
                if sy < 0 or sy * stride >= len(pixel_data): continue
                idx = sy * stride + x * 4
                if idx < 0 or idx + 2 >= len(pixel_data): continue
                brightness = (pixel_data[idx] + pixel_data[idx+1] + pixel_data[idx+2]) / 3.0
                black = 255.0 - brightness
                if black > max_black: max_black = black
            black_count += max_black
            
        res = black_count / max(1, samples)
        score_cache[y_int] = res
        return res

    search_cs = cs[:min(15, n)]
    best_score = float('-inf')
    best_5 = None
    best_spatium = 0
    
    for combo in itertools.combinations(search_cs, 5):
        gaps = [combo[i+1] - combo[i] for i in range(4)]
        mean_gap = sum(gaps) / 4.0
        
        if mean_gap < 4 or mean_gap > 40:
            continue
            
        variance = sum((g - mean_gap) ** 2 for g in gaps)
        
        if variance > 50:
            continue
            
        total_blackness = sum(score_y(y) for y in combo)
        
        # Check white space BETWEEN lines to reject thick solid blocks of ink
        total_whitespace = sum(score_y((combo[i] + combo[i+1]) / 2.0) for i in range(4))
        
        # If the space between lines is also black, it's not a staff, it's a solid line/box
        score = total_blackness - (variance * 10) - (total_whitespace * 2)
        
        if score > best_score:
            best_score = score
            best_5 = list(combo)
            best_spatium = mean_gap
            
    if best_score < 0 or best_5 is None:
        return cs[:5], float(cs[min(4, n-1)] - cs[0]) / max(1, min(4, n-1)), cs[0], cs[min(4, n-1)], False
        
    return best_5, best_spatium, best_5[0], best_5[4], True


def trace_staff_lines(staff_lines, pixel_data, stride, image_width, sample_interval=20):
    if staff_lines is None or len(staff_lines) < 5: return None
    spatium = (staff_lines[4] - staff_lines[0]) / 4
    search_range = 3
    num_samples = int(np.ceil(image_width / sample_interval)) + 1
    
    samples = []
    for si in range(num_samples):
        x = min(si * sample_interval, image_width - 1)
        best_offset = 0
        best_score = -1
        
        for offset in range(-search_range, search_range + 1):
            score = 0
            for line in range(5):
                y = int(round(staff_lines[line] + offset))
                if y < 0 or y * stride >= len(pixel_data): continue
                
                max_black = 0
                for dy in range(-1, 2):
                    sy = y + dy
                    if sy < 0: continue
                    idx = sy * stride + x * 4
                    if idx < 0 or idx + 2 >= len(pixel_data): continue
                    brightness = (pixel_data[idx] + pixel_data[idx+1] + pixel_data[idx+2]) / 3
                    black = 255 - brightness
                    if black > max_black: max_black = black
                score += max_black
            if score > best_score:
                best_score = score
                best_offset = offset
        samples.append({"x": x, "offset": best_offset})
        
    def smooth(samps):
        if len(samps) <= 2: return samps
        res = [samps[0]]
        for i in range(1, len(samps)-1):
            a, b, c = samps[i-1]["offset"], samps[i]["offset"], samps[i+1]["offset"]
            med = max(min(a,b), min(max(a,b), c))
            res.append({"x": samps[i]["x"], "offset": med})
        res.append(samps[-1])
        return res
        
    smoothed = smooth(samples)
    
    traced_lines = []
    for line in range(5):
        line_y = np.zeros(image_width)
        for px in range(image_width):
            s_idx = px // sample_interval
            s_next = min(s_idx + 1, len(smoothed) - 1)
            if s_idx >= len(smoothed): s_idx = len(smoothed) - 1
            
            x0 = smoothed[s_idx]["x"]
            x1 = smoothed[s_next]["x"]
            o0 = smoothed[s_idx]["offset"]
            o1 = smoothed[s_next]["offset"]
            
            t = (px - x0) / (x1 - x0) if x1 != x0 else 0
            t = max(0, min(1, t))
            line_y[px] = staff_lines[line] + o0 + t * (o1 - o0)
        traced_lines.append(line_y)
    return traced_lines

def generate_candidates_and_features(system, stride, pixel_data, image_width):
    dx = 3
    mtdrmpl = 0.5
    voorna = 0.2
    zwgrens = 0.7

    raw_cs = get_system_seed_lines(system)
    xs = system["xs"]
    if len(raw_cs) < 2:
        return [], []

    staff_5, spatium, top_y_raw, bot_y_raw, is_valid = normalize_staff_lines(
        raw_cs, pixel_data, stride, image_width
    )
    if not is_valid:
        return [], []
    top_y = int(round(top_y_raw))
    bot_y = int(round(bot_y_raw))
    if spatium <= 0:
        return [], []

    traced_lines = build_effective_traced_lines(system, staff_5, pixel_data, stride, image_width)

    max_wit = 0
    for col in range(image_width):
        local_top = int(round(traced_lines[0][col])) if traced_lines else top_y
        local_bot = int(round(traced_lines[4][col])) if traced_lines else bot_y
        col_sum = 0
        row_count = 0
        for row in range(local_top, local_bot):
            idx = row * stride + col * 4
            if idx + 2 >= len(pixel_data) or idx < 0:
                continue
            col_sum += pixel_data[idx] + pixel_data[idx + 1] + pixel_data[idx + 2]
            row_count += 1
        avg = col_sum / (3 * row_count) if row_count > 0 else 0
        if avg > max_wit:
            max_wit = avg

    wit_threshold = 3 * max_wit * zwgrens

    num_cols = image_width
    t_arr = np.zeros(num_cols)
    y_arr = np.zeros(num_cols)
    ext_val = int(round(1 * spatium))

    for col in range(num_cols):
        local_top = int(round(traced_lines[0][col])) if traced_lines else top_y
        local_bot = int(round(traced_lines[4][col])) if traced_lines else bot_y
        local_height = local_bot - local_top
        if local_height <= 0:
            continue

        ext_top = max(0, local_top - ext_val)
        ext_bot = min(len(pixel_data) // stride - 1, local_bot + ext_val)

        b_sum, b_rows, black_count = 0, 0, 0

        for row in range(ext_top, ext_bot + 1):
            row_off = row * stride
            if row_off < 0 or row_off + num_cols * 4 > len(pixel_data):
                continue
            col_idx = row_off + col * 4
            if col_idx + 2 < len(pixel_data) and col_idx >= 0:
                b_sum += int(pixel_data[col_idx]) + int(pixel_data[col_idx + 1]) + int(pixel_data[col_idx + 2])
                b_rows += 1

        for row in range(local_top, local_bot + 1):
            row_off = row * stride
            if row_off < 0 or row_off + num_cols * 4 > len(pixel_data):
                continue
            p_idx = row_off + col * 4
            if p_idx + 2 >= len(pixel_data) or p_idx < 0:
                continue
            px_b = int(pixel_data[p_idx]) + int(pixel_data[p_idx + 1]) + int(pixel_data[p_idx + 2])
            adj_b = 765
            if col + 1 < num_cols:
                a_idx = row_off + (col + 1) * 4
                if a_idx + 2 < len(pixel_data):
                    adj_b = int(pixel_data[a_idx]) + int(pixel_data[a_idx + 1]) + int(pixel_data[a_idx + 2])
            if min(px_b, adj_b) < wit_threshold:
                black_count += 1

        t_arr[col] = b_sum / (3 * b_rows) if b_rows > 0 else 0
        y_arr[col] = black_count

    q = xs["x1"] + 50
    u = xs["x2"] - 20
    if q >= u:
        q, u = xs["x1"], xs["x2"]
    u = min(u, num_cols)
    q = min(q, num_cols)

    sorted_y = sorted([y_arr[c] for c in range(q, u)], reverse=True)
    max_black_count = sorted_y[0] if sorted_y else 0

    left_whites = []
    right_whites = []
    for col in range(q, u):
        if y_arr[col] > max_black_count * mtdrmpl:
            if col - dx >= 0:
                left_whites.append(t_arr[col - dx])
            if col + dx < num_cols:
                right_whites.append(t_arr[col + dx])

    left_whites.sort(reverse=True)
    right_whites.sort(reverse=True)
    v_base = left_whites[len(left_whites) // 2] if len(left_whites) >= 5 else (left_whites[0] if left_whites else 0)
    w_base = right_whites[len(right_whites) // 2] if len(right_whites) >= 5 else (right_whites[0] if right_whites else 0)

    candidates = []

    for col in range(5, num_cols - 5):
        if y_arr[col] < max_black_count * mtdrmpl:
            continue
        if col - dx < 0 or t_arr[col - dx] < v_base * voorna:
            continue
        if col + dx >= num_cols or t_arr[col + dx] < w_base * voorna:
            continue

        local_top = int(round(traced_lines[0][col])) if traced_lines else top_y
        local_bot = int(round(traced_lines[4][col])) if traced_lines else bot_y
        local_height = local_bot - local_top

        col_scores = []
        for tc in range(col - 2, col + 3):
            if tc < 0 or tc >= num_cols:
                continue

            tc_max_consec = 0
            tc_consec = 0
            for r in range(local_top, local_bot + 1):
                row_off = r * stride
                if row_off < 0 or row_off + num_cols * 4 > len(pixel_data):
                    continue
                is_dark_tc = False
                p_idx = row_off + tc * 4
                if p_idx + 2 < len(pixel_data) and p_idx >= 0:
                    if (pixel_data[p_idx] + pixel_data[p_idx + 1] + pixel_data[p_idx + 2]) / 3 < 128:
                        is_dark_tc = True

                if is_dark_tc:
                    tc_consec += 1
                    if tc_consec > tc_max_consec:
                        tc_max_consec = tc_consec
                else:
                    tc_consec = 0

            col_scores.append((tc, tc_max_consec))

        col_scores.sort(key=lambda x: x[1], reverse=True)
        absolute_max = col_scores[0][1]
        best_cols = [x[0] for x in col_scores if x[1] >= absolute_max - 2]
        best_cols.sort()

        best_col = best_cols[len(best_cols) // 2]
        best_max_consec = absolute_max

        if local_height > 0 and (best_max_consec / local_height) < 0.7:
            continue

        candidates.append(best_col)

    return candidates, []
