-- 0003-classification-codes: one classification vocabulary across the five
-- platforms (bayt-al-hikma `classification`, spec/classification-levels.json).
-- Codes are UNCLASSIFIED, CUI, CONFIDENTIAL, SECRET, TOP_SECRET. README §8's
-- 'UNCLASS' default becomes 'UNCLASSIFIED', and stored old spellings are
-- rewritten to their codes (FOUO is CUI). Unknown labels are left as written:
-- they rank above every known level, which errs on the side of protection.

ALTER TABLE entities ALTER COLUMN classification SET DEFAULT 'UNCLASSIFIED';
ALTER TABLE geofences ALTER COLUMN classification SET DEFAULT 'UNCLASSIFIED';

UPDATE entities SET classification = CASE upper(trim(classification))
    WHEN 'UNCLASS' THEN 'UNCLASSIFIED'
    WHEN 'UNCLAS' THEN 'UNCLASSIFIED'
    WHEN 'U' THEN 'UNCLASSIFIED'
    WHEN 'FOUO' THEN 'CUI'
    WHEN 'TOP SECRET' THEN 'TOP_SECRET'
    ELSE classification END
  WHERE upper(trim(classification)) IN ('UNCLASS', 'UNCLAS', 'U', 'FOUO', 'TOP SECRET');

UPDATE geofences SET classification = CASE upper(trim(classification))
    WHEN 'UNCLASS' THEN 'UNCLASSIFIED'
    WHEN 'UNCLAS' THEN 'UNCLASSIFIED'
    WHEN 'U' THEN 'UNCLASSIFIED'
    WHEN 'FOUO' THEN 'CUI'
    WHEN 'TOP SECRET' THEN 'TOP_SECRET'
    ELSE classification END
  WHERE upper(trim(classification)) IN ('UNCLASS', 'UNCLAS', 'U', 'FOUO', 'TOP SECRET');
