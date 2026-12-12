-- Keep the production IDs used in part PDF filenames.
INSERT INTO instruments (instrument_id, instrument_name, part_number, instrument_key, instrument_group_id)
SELECT part.instrument_id, part.instrument_name, part.part_number, '', 1
FROM (
    SELECT 98 AS instrument_id, 'Viola' AS instrument_name, '1' AS part_number
    UNION ALL SELECT 99, 'Viola', '2'
    UNION ALL SELECT 100, 'Cello', '1'
    UNION ALL SELECT 101, 'Cello', '2'
    UNION ALL SELECT 105, 'Violins', '1 & 2'
) AS part
WHERE NOT EXISTS (
    SELECT 1
    FROM instruments AS existing
    WHERE (existing.instrument_name = part.instrument_name
        OR (part.instrument_id = 105 AND existing.instrument_name = 'Violin'))
      AND existing.part_number = part.part_number
      AND existing.instrument_key = ''
      AND existing.instrument_group_id = 1
);
