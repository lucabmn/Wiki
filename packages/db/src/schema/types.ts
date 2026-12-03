import { createId } from "@paralleldrive/cuid2";
import { customType, text, timestamp } from "drizzle-orm/pg-core";

/** pgvector column without a fixed dimension; the HNSW index casts per configured dimension. */
export const vector = customType<{ data: number[]; driverData: string }>({
  dataType: () => "vector",
  toDriver: (value) => `[${value.join(",")}]`,
  fromDriver: (value) => JSON.parse(value) as number[],
});

export const tsvector = customType<{ data: string }>({
  dataType: () => "tsvector",
});

export const id = () =>
  text()
    .primaryKey()
    .$defaultFn(() => createId());

export const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

export const updatedAt = () =>
  timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
