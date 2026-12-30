import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { SpaceTile } from "@octavo/ui/space-tile";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { shortDay } from "#/features/tasks/days.ts";
import { isOverdue, toReadQuery } from "./queries.ts";

/** Home: pages the person is asked to confirm. Renders nothing without any. */
export function ToRead() {
  const id = useId();
  const { data } = useQuery(toReadQuery);
  if (!data?.items.length) return null;
  const more = data.total - data.items.length;
  return (
    <section aria-labelledby={id} className="mt-12">
      <h2 id={id} className="mb-3 text-md font-semibold text-fg">
        {m.read_requests_home_title()}
      </h2>
      <ul className="divide-y divide-line border-y border-line">
        {data.items.map((item) => (
          <li key={item.pageId}>
            <Link
              to="/pages/$pageId"
              params={{ pageId: item.pageId }}
              className="-mx-2 flex items-center gap-3 rounded-md px-2 py-3 transition-colors duration-(--dur-fast) hover:bg-hover"
            >
              <SpaceTile color={item.spaceColor} icon={item.spaceIcon} size={22} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-fg">
                  {item.title || m.common_untitled()}
                </span>
                {item.requestedByName ? (
                  <span className="mt-0.5 block truncate text-xs text-subtle">
                    {m.read_requests_home_by({ name: item.requestedByName })}
                  </span>
                ) : null}
              </span>
              {item.dueOn ? (
                <span
                  className={cx(
                    "shrink-0 text-xs",
                    isOverdue(item.dueOn) ? "font-medium text-danger" : "text-subtle",
                  )}
                >
                  {m.read_requests_people_due({ date: shortDay(item.dueOn) })}
                </span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <Link to="/inbox" className="mt-3 inline-block rounded-sm text-sm text-muted hover:text-fg">
          {m.read_requests_home_more({ count: more })}
        </Link>
      ) : null}
    </section>
  );
}
