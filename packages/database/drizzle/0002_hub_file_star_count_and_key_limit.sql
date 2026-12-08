ALTER TABLE "hub_pipeline" DROP COLUMN "tool";--> statement-breakpoint
-- Hub pipelines published before the Hub kept the `.hexlode` file as it is had the graph at the top
-- level. Move it under `pipeline`, keep `tool` and `requires`, and mark the file as version 2.
UPDATE "hub_pipeline"
SET "pipeline" = jsonb_build_object(
    'format', "pipeline" -> 'format',
    'version', 2,
    'name', coalesce("pipeline" -> 'name', to_jsonb(''::text)),
    'pipeline', jsonb_build_object(
      'nodes', coalesce("pipeline" -> 'nodes', '[]'::jsonb),
      'connections', coalesce("pipeline" -> 'connections', '[]'::jsonb)
    )
  )
  || CASE WHEN "pipeline" ? 'tool' THEN jsonb_build_object('tool', "pipeline" -> 'tool') ELSE '{}'::jsonb END
  || CASE WHEN "pipeline" ? 'requires' THEN jsonb_build_object('requires', "pipeline" -> 'requires') ELSE '{}'::jsonb END
WHERE "pipeline" ? 'nodes' AND NOT "pipeline" ? 'pipeline';--> statement-breakpoint
-- `hub_pipeline.star_count` follows the `hub_star` rows, whoever removes them: an unstar, or the
-- cascade when a user is deleted.
CREATE FUNCTION "hub_star_count_sync"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE "hub_pipeline" SET "star_count" = "star_count" + 1 WHERE "id" = NEW."pipeline_id";
    RETURN NEW;
  END IF;
  UPDATE "hub_pipeline" SET "star_count" = greatest("star_count" - 1, 0) WHERE "id" = OLD."pipeline_id";
  RETURN OLD;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "hub_star_count_sync" AFTER INSERT OR DELETE ON "hub_star" FOR EACH ROW EXECUTE FUNCTION "hub_star_count_sync"();--> statement-breakpoint
UPDATE "hub_pipeline" SET "star_count" = (
  SELECT count(*) FROM "hub_star" WHERE "hub_star"."pipeline_id" = "hub_pipeline"."id"
);--> statement-breakpoint
-- At most 20 API keys per user (API_KEY_MAX_PER_USER in @hexlode/api-contract). The lock on the user
-- makes concurrent inserts for one user take turns, so each counts the keys the others committed.
CREATE FUNCTION "apikey_limit_per_user"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('apikey:' || NEW."reference_id", 0));
  IF (SELECT count(*) FROM "apikey" WHERE "reference_id" = NEW."reference_id") >= 20 THEN
    RAISE EXCEPTION 'A user can have at most 20 API keys' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "apikey_limit_per_user" BEFORE INSERT ON "apikey" FOR EACH ROW EXECUTE FUNCTION "apikey_limit_per_user"();
