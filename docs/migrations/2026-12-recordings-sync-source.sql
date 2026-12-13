-- Add sync_source column to distinguish manually tapped recordings from DTW-generated ones.
-- DTW-generated recordings skip leaderboard credit and are excluded as DTW reference inputs.
ALTER TABLE recordings
    ADD COLUMN sync_source ENUM('manual', 'dtw') NOT NULL DEFAULT 'manual' AFTER youtube_id;
