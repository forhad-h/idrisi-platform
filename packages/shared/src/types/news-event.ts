import { columnsOf } from "./columns.js";
import type { JsonObject, PointGeometry } from "./geo.js";

/** A row of `news_events`: a geocoded article (GDELT, RSS). */
export interface NewsEventRow {
  readonly id: string;
  /** 'gdelt', 'rss-bbc', 'rss-reuters', … */
  readonly source: string;
  readonly headline: string;
  readonly url: string | null;
  readonly published_at: Date | null;
  readonly geom: PointGeometry | null;
  readonly location_name: string | null;
  /** Ids of linked `entities`. */
  readonly entities_mentioned: string[] | null;
  /** GDELT tone, -100 to +100. */
  readonly tone: number | null;
  readonly themes: string[] | null;
  readonly raw_payload: JsonObject | null;
}

export const NEWS_EVENT_COLUMNS = columnsOf<NewsEventRow>({
  id: true,
  source: true,
  headline: true,
  url: true,
  published_at: true,
  geom: true,
  location_name: true,
  entities_mentioned: true,
  tone: true,
  themes: true,
  raw_payload: true,
});
