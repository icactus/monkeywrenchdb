-- Keep the production IDs used in part PDF filenames.
INSERT INTO instruments (instrument_id, instrument_name, part_number, instrument_key, instrument_group_id)
SELECT part.instrument_id, part.instrument_name, part.part_number, '', part.instrument_group_id
FROM (
    SELECT 106 AS instrument_id, 'Flute' AS instrument_name, '1/2' AS part_number, 2 AS instrument_group_id
    UNION ALL SELECT 107, 'Flute', '3/4', 2
    UNION ALL SELECT 108, 'Oboe', '1/2', 2
    UNION ALL SELECT 109, 'Oboe', '3/bass', 2
    UNION ALL SELECT 110, 'Clarinet', '1/2', 2
    UNION ALL SELECT 111, 'Clarinet', '3', 2
    UNION ALL SELECT 112, 'Bassoon', '1/2', 2
    UNION ALL SELECT 113, 'Bassoon', '3', 2
    UNION ALL SELECT 114, 'French Horn', '1/2', 3
    UNION ALL SELECT 115, 'French Horn', '3/4', 3
    UNION ALL SELECT 116, 'French Horn', '5/6', 3
    UNION ALL SELECT 117, 'Trumpet', '1/2', 3
    UNION ALL SELECT 118, 'Trumpet', '3/4', 3
    UNION ALL SELECT 119, 'Trombone', '1/2', 3
    UNION ALL SELECT 120, 'Tenor Tuba', NULL, 3
) AS part
WHERE NOT EXISTS (
    SELECT 1
    FROM instruments AS existing
    WHERE existing.instrument_id = part.instrument_id
       OR (existing.instrument_name = part.instrument_name
           AND existing.part_number <=> part.part_number
           AND existing.instrument_key = ''
           AND existing.instrument_group_id = part.instrument_group_id)
);
