-- Keep the production ID used in combined Cello/Bass part PDF filenames.
INSERT INTO instruments (instrument_id, instrument_name, part_number, instrument_key, instrument_group_id)
SELECT 124, 'Cello/Bass', NULL, '', 1
WHERE NOT EXISTS (
    SELECT 1
    FROM instruments AS existing
    WHERE existing.instrument_id = 124
       OR (existing.instrument_name = 'Cello/Bass'
           AND existing.part_number IS NULL
           AND existing.instrument_key = ''
           AND existing.instrument_group_id = 1)
);
