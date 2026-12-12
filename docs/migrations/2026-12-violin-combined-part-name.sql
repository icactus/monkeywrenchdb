-- Use the existing Violin library filter for the combined part.
UPDATE instruments
SET instrument_name = 'Violin'
WHERE instrument_id = 105
  AND instrument_name = 'Violins'
  AND part_number = '1 & 2'
  AND instrument_key = ''
  AND instrument_group_id = 1;
