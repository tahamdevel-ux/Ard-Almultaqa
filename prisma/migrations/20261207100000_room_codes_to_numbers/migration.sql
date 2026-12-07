-- office rooms carry no agent letter any more (s1, a2 ...): every room of a trip becomes a plain number 1..n,
-- coded rooms first (by code, then number) and the old plain rooms after them, so no number repeats. Nothing is deleted.
-- (the unique index is on trip + code + seq, so the numbers are moved out of the way first)
CREATE TEMP TABLE "_room_rank" AS
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "tripId" ORDER BY ("code" IS NULL), "code", "seq") AS n FROM "OfficeRoom";
UPDATE "OfficeRoom" SET "seq" = "seq" + 100000;
UPDATE "OfficeRoom" r SET "code" = NULL, "seq" = k.n FROM "_room_rank" k WHERE k."id" = r."id";
DROP TABLE "_room_rank";
