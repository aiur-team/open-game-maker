ALTER TABLE `scene_heads` ADD `name` text;--> statement-breakpoint
-- An earlier editor build embedded the title in revision one. Keep the revision readable by older APIs.
UPDATE scene_heads
SET name = json_extract(first_revision.revision, '$.name')
FROM scene_revisions AS first_revision
WHERE first_revision.game_id = scene_heads.game_id
  AND first_revision.scene = scene_heads.scene
  AND first_revision.rev = 1
  AND CASE WHEN json_valid(first_revision.revision) THEN
    json_type(first_revision.revision, '$.name') = 'text'
    AND json_extract(first_revision.revision, '$.source') = 'editor'
    AND json_extract(first_revision.revision, '$.author') NOT LIKE 'agent:%'
  END;--> statement-breakpoint
UPDATE scene_revisions
SET revision = json_remove(revision, '$.name')
WHERE CASE WHEN json_valid(revision) THEN json_type(revision, '$.name') END IS NOT NULL;
