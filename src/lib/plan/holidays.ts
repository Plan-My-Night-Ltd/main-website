// The nights when our normal weekly hours can't be trusted. We only hold a venue's usual
// week, so on these dates the plan says so instead of showing normal hours as fact.

export type Holiday = { name: string; line: string };

const holidays: Record<string, Holiday> = {
  "12-24": {
    name: "Christmas Eve",
    line: "Many places close early on Christmas Eve, and so does the Tube. The times here are usual hours, so check with each venue before you go.",
  },
  "12-25": {
    name: "Christmas Day",
    line: "Most venues close on Christmas Day, and there's no Tube. The times here are usual hours, so check each venue is open before you go.",
  },
  "12-26": {
    name: "Boxing Day",
    line: "Some venues close or open for shorter hours on Boxing Day, and the Tube runs less often. The times here are usual hours, so check before you go.",
  },
  "12-31": {
    name: "New Year's Eve",
    line: "Many venues sell tickets or set menus on New Year's Eve and fill up early. The times here are usual hours, so check and book ahead.",
  },
  "01-01": {
    name: "New Year's Day",
    line: "Some venues close or open late on New Year's Day. The times here are usual hours, so check with each venue before you go.",
  },
};

/** The holiday on a YYYY-MM-DD date, or null on an ordinary night. */
export function holidayOn(isoDate: string): Holiday | null {
  return holidays[isoDate.slice(5)] ?? null;
}
