export interface TimezoneOption {
  value: string;
  label: string;
  group: string;
}

export const TIMEZONES: TimezoneOption[] = [
  // UTC
  {
    value: "UTC",
    label: "(UTC+00:00) Coordinated Universal Time (UTC)",
    group: "Universal",
  },

  // North America
  {
    value: "America/New_York",
    label: "(UTC-05:00) Eastern Time (US & Canada) - New York",
    group: "North America",
  },
  {
    value: "America/Chicago",
    label: "(UTC-06:00) Central Time (US & Canada) - Chicago",
    group: "North America",
  },
  {
    value: "America/Denver",
    label: "(UTC-07:00) Mountain Time (US & Canada) - Denver",
    group: "North America",
  },
  {
    value: "America/Phoenix",
    label: "(UTC-07:00) Arizona - Phoenix (No DST)",
    group: "North America",
  },
  {
    value: "America/Los_Angeles",
    label: "(UTC-08:00) Pacific Time (US & Canada) - Los Angeles",
    group: "North America",
  },
  {
    value: "America/Anchorage",
    label: "(UTC-09:00) Alaska - Anchorage",
    group: "North America",
  },
  {
    value: "Pacific/Honolulu",
    label: "(UTC-10:00) Hawaii - Honolulu",
    group: "North America",
  },
  {
    value: "America/Toronto",
    label: "(UTC-05:00) Eastern Time - Toronto",
    group: "North America",
  },
  {
    value: "America/Vancouver",
    label: "(UTC-08:00) Pacific Time - Vancouver",
    group: "North America",
  },
  {
    value: "America/Mexico_City",
    label: "(UTC-06:00) Mexico City",
    group: "North America",
  },

  // South America
  {
    value: "America/Sao_Paulo",
    label: "(UTC-03:00) Brasilia, Sao Paulo",
    group: "South America",
  },
  {
    value: "America/Buenos_Aires",
    label: "(UTC-03:00) Buenos Aires",
    group: "South America",
  },
  {
    value: "America/Bogota",
    label: "(UTC-05:00) Bogota, Lima, Quito",
    group: "South America",
  },
  {
    value: "America/Santiago",
    label: "(UTC-04:00) Santiago",
    group: "South America",
  },

  // Europe
  {
    value: "Europe/London",
    label: "(UTC+00:00) London, Dublin, Edinburgh",
    group: "Europe",
  },
  {
    value: "Europe/Paris",
    label: "(UTC+01:00) Paris, Brussels, Madrid",
    group: "Europe",
  },
  {
    value: "Europe/Berlin",
    label: "(UTC+01:00) Berlin, Frankfurt, Rome, Amsterdam",
    group: "Europe",
  },
  {
    value: "Europe/Warsaw",
    label: "(UTC+01:00) Warsaw, Prague, Vienna",
    group: "Europe",
  },
  {
    value: "Europe/Athens",
    label: "(UTC+02:00) Athens, Bucharest, Helsinki",
    group: "Europe",
  },
  {
    value: "Europe/Istanbul",
    label: "(UTC+03:00) Istanbul",
    group: "Europe",
  },
  {
    value: "Europe/Moscow",
    label: "(UTC+03:00) Moscow, St. Petersburg",
    group: "Europe",
  },

  // Middle East & Africa
  {
    value: "Asia/Dubai",
    label: "(UTC+04:00) Dubai, Abu Dhabi, Muscat",
    group: "Middle East",
  },
  {
    value: "Asia/Riyadh",
    label: "(UTC+03:00) Riyadh, Kuwait",
    group: "Middle East",
  },
  {
    value: "Asia/Jerusalem",
    label: "(UTC+02:00) Jerusalem, Tel Aviv",
    group: "Middle East",
  },
  {
    value: "Africa/Cairo",
    label: "(UTC+02:00) Cairo",
    group: "Africa",
  },
  {
    value: "Africa/Johannesburg",
    label: "(UTC+02:00) Johannesburg, Pretoria",
    group: "Africa",
  },
  {
    value: "Africa/Lagos",
    label: "(UTC+01:00) Lagos",
    group: "Africa",
  },
  {
    value: "Africa/Nairobi",
    label: "(UTC+03:00) Nairobi",
    group: "Africa",
  },

  // Asia
  {
    value: "Asia/Karachi",
    label: "(UTC+05:00) Islamabad, Karachi",
    group: "Asia",
  },
  {
    value: "Asia/Kolkata",
    label: "(UTC+05:30) Mumbai, New Delhi, Kolkata",
    group: "Asia",
  },
  {
    value: "Asia/Dhaka",
    label: "(UTC+06:00) Dhaka",
    group: "Asia",
  },
  {
    value: "Asia/Bangkok",
    label: "(UTC+07:00) Bangkok, Hanoi, Jakarta",
    group: "Asia",
  },
  {
    value: "Asia/Singapore",
    label: "(UTC+08:00) Singapore, Kuala Lumpur",
    group: "Asia",
  },
  {
    value: "Asia/Hong_Kong",
    label: "(UTC+08:00) Hong Kong, Beijing",
    group: "Asia",
  },
  {
    value: "Asia/Shanghai",
    label: "(UTC+08:00) Shanghai, Taipei",
    group: "Asia",
  },
  {
    value: "Asia/Tokyo",
    label: "(UTC+09:00) Tokyo, Osaka",
    group: "Asia",
  },
  {
    value: "Asia/Seoul",
    label: "(UTC+09:00) Seoul",
    group: "Asia",
  },

  // Australia & Pacific
  {
    value: "Australia/Perth",
    label: "(UTC+08:00) Perth",
    group: "Australia & Pacific",
  },
  {
    value: "Australia/Adelaide",
    label: "(UTC+09:30) Adelaide",
    group: "Australia & Pacific",
  },
  {
    value: "Australia/Sydney",
    label: "(UTC+10:00) Sydney, Melbourne, Brisbane",
    group: "Australia & Pacific",
  },
  {
    value: "Pacific/Auckland",
    label: "(UTC+12:00) Auckland, Wellington",
    group: "Australia & Pacific",
  },
  {
    value: "Pacific/Fiji",
    label: "(UTC+12:00) Fiji",
    group: "Australia & Pacific",
  },
];

export const TIMEZONE_GROUPS = Array.from(
  new Set(TIMEZONES.map((tz) => tz.group))
);

export function getGroupedTimezones(): [string, TimezoneOption[]][] {
  const map = new Map<string, TimezoneOption[]>();
  for (const tz of TIMEZONES) {
    if (!map.has(tz.group)) map.set(tz.group, []);
    map.get(tz.group)!.push(tz);
  }
  return Array.from(map.entries());
}

export function getTimezoneLabel(value?: string | null): string {
  if (!value) return "(UTC+00:00) UTC";
  const found = TIMEZONES.find((tz) => tz.value === value);
  if (found) return found.label;

  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: value,
      timeZoneName: "shortOffset",
    });
    const parts = formatter.formatToParts(new Date());
    const offsetPart = parts.find((p) => p.type === "timeZoneName")?.value;
    if (offsetPart) {
      return `(${offsetPart}) ${value}`;
    }
  } catch {
    // fallback
  }

  return value;
}

