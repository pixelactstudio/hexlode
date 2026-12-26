# OPFS for Output nodes and the step cache

Output nodes and the step cache write items to the Origin Private File System, not to memory or
IndexedDB. OPFS stores data on disk, so memory use does not grow with batch size, and a worker can
write to it with synchronous access handles. The ZIP is built by streaming from OPFS, and the
browser receives it as a file backed by OPFS.

## Consequences

- Temporary run files are deleted after delivery, when a new run starts, and on the next visit.
  Each tab holds a Web Lock for its latest run until it starts another run or closes, and
  clearing skips locked runs, so one tab never deletes files another tab is still using.
- Storage in OPFS is strictly necessary for the run the user started, so it needs no consent under
  the EU ePrivacy rules.
- The step cache has a 5 GB default budget and deletes the least recently used results when full.
  Caching every node for large batches can need tens of gigabytes, so recomputing from the nearest
  cached node is cheaper than an unbounded cache.
- Raw pixels are stored only when making them again, from the nearest stored result, takes clearly
  longer than writing and reading them: 72 MB for a padded 12-megapixel photo costs more than the
  padding. The entry then records that its result is rebuilt, and a hit that needs the pixels runs
  the node again. Encoded files and raw results under 1 MB are always stored.
- A worker goes on with the pipeline while a result is written, with at most one write waiting. An
  item ends only once its results are on disk, and readers still never see half a file.

A browser with the site's storage blocked rejects OPFS with a `SecurityError`, so the page could not
run at all. There the same files go to a directory kept in memory, one engine worker runs, so the
items waiting at combining nodes stay where it can read them, and there is no step cache.
