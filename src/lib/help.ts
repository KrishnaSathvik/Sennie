/** What kind of danger someone may be in. It decides which help is right. */
export const DANGERS = ["self", "abuse", "others", "medical"] as const;
export type Danger = (typeof DANGERS)[number];

/** A line to reach. `text` is a number that takes messages, `say` what to write. */
export type Line = { name: string; call?: string; text?: string; say?: string; link?: string };
type Place = { name: string; emergency: string; talk: Line; abuse: Line };

/**
 * Checked on December 13, 2026 on the service's own page or a government one, named beside each.
 * Never add one from memory: a wrong number here can cost a life. Anywhere else gets findahelpline.com.
 */
const PLACES: Record<string, Place> = {
  // 988lifeline.org, thehotline.org
  US: { name: "the US", emergency: "911", talk: { name: "988 Lifeline", call: "988", text: "988" }, abuse: { name: "Domestic Violence Hotline", call: "1-800-799-7233", text: "88788", say: "START" } },
  // 988.ca. Each province has its own line for violence at home, all on the government's page.
  CA: { name: "Canada", emergency: "911", talk: { name: "988 Helpline", call: "988", text: "988" }, abuse: { name: "Lines for your province", link: "https://www.canada.ca/en/public-health/services/health-promotion/stop-family-violence/services.html" } },
  // samaritans.org, nationaldahelpline.org.uk. gov.uk lists that one for England and others for the other nations.
  GB: { name: "the UK", emergency: "999", talk: { name: "Samaritans", call: "116 123" }, abuse: { name: "Domestic Abuse Helpline, England", call: "0808 2000 247", link: "https://www.gov.uk/guidance/domestic-abuse-how-to-get-help" } },
  // samaritans.org/ireland, womensaid.ie
  IE: { name: "Ireland", emergency: "112", talk: { name: "Samaritans", call: "116 123" }, abuse: { name: "Women’s Aid", call: "1800 341 900" } },
  // lifeline.org.au, 1800respect.org.au
  AU: { name: "Australia", emergency: "000", talk: { name: "Lifeline", call: "13 11 14", text: "0477 13 11 14" }, abuse: { name: "1800RESPECT", call: "1800 737 732", text: "0458 737 732" } },
  // 1737.org.nz, womensrefuge.org.nz
  NZ: { name: "New Zealand", emergency: "111", talk: { name: "1737", call: "1737", text: "1737" }, abuse: { name: "Women’s Refuge", call: "0800 733 843" } },
  // pib.gov.in releases 2321522 and 2226319 (Tele-MANAS), 2116557 (181 and 112)
  IN: { name: "India", emergency: "112", talk: { name: "Tele-MANAS", call: "14416" }, abuse: { name: "Women Helpline", call: "181" } },
  // telefonseelsorge.de, hilfetelefon.de, and the EU's page on 112
  DE: { name: "Germany", emergency: "112", talk: { name: "TelefonSeelsorge", call: "0800 1110111" }, abuse: { name: "Hilfetelefon", call: "116 016" } },
  // 3114.fr, arretonslesviolences.gouv.fr
  FR: { name: "France", emergency: "112", talk: { name: "3114", call: "3114" }, abuse: { name: "3919", call: "3919" } },
  // sanidad.gob.es/linea024, violenciagenero.igualdad.gob.es
  ES: { name: "Spain", emergency: "112", talk: { name: "Línea 024", call: "024" }, abuse: { name: "016", call: "016" } },
};

export const ELSEWHERE = "https://findahelpline.com";

/** One spelling for a time zone, so old and new names of the same one match. */
const canonical = (zone: string) => new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;

type Zoned = Intl.Locale & { getTimeZones?: () => string[] | undefined };

/** The country a phone's time zone belongs to, if it is one we have numbers for. Nothing else about where they are is used. */
export function countryOf(zone: string): string | null {
  try {
    const wanted = canonical(zone);
    for (const country of Object.keys(PLACES)) {
      const zones = (new Intl.Locale(`und-${country}`) as Zoned).getTimeZones?.();
      if (zones?.some((item) => canonical(item) === wanted)) return country;
    }
  } catch {} // An unknown zone.
  return null;
}

export type Help = { emergency: string | null; line: Line | null; other: Line | null; known: boolean };

/** The help that fits: where they are, and what is wrong. */
export function helpFor(danger: Danger | null, country: string | null): Help {
  const place = country ? PLACES[country] : undefined;
  if (!place) return { emergency: null, line: null, other: null, known: false };
  const { emergency, talk, abuse } = place;
  if (danger === "medical") return { emergency, line: null, other: null, known: true };
  return danger === "abuse" ? { emergency, line: abuse, other: null, known: true } : { emergency, line: talk, other: danger === "self" ? null : abuse, known: true };
}

const inWords = ({ name, call, text, say }: Line) =>
  [name, call && `call ${call}`, text && (text === call ? "or text the same number" : `or text ${say ? `${say} to ` : ""}${text}`)].filter(Boolean).join(", ");

/** What Sennie may say out loud. It may name no other number. */
export function helpInWords(country: string | null): string {
  const place = country ? PLACES[country] : undefined;
  const rest = "If they say they are in another country, name no number: put that country in `country` and the right ones show on their screen.";
  if (!place) return `Help where they are: you do not know their country, so name no number. Say "your local emergency number", and that the screen has a way to find a line. ${rest}`;
  return `Help where they are, going by their phone's clock (${place.name}): emergency services, ${place.emergency}. Someone to talk to about suicide or despair: ${inWords(place.talk)}. Hurt or threatened at home: ${inWords(place.abuse)}${place.abuse.call ? "" : ", which the screen links to"}. ${rest}`;
}

/** For when the danger was understood but no reply could be written. */
export const PLAIN_HELP: Record<Danger, string> = {
  self: "I’m worried about you. Please reach a person now. The numbers are on your screen. If you have taken something or might hurt yourself soon, call emergency services.",
  abuse: "I’m worried about your safety. If you are in danger now, call emergency services as soon as you safely can. There is a line for this on your screen.",
  others: "I’m worried about what could happen. Please get some distance now and reach a person. The numbers are on your screen.",
  medical: "This could be an emergency. Please call emergency services now. The number is on your screen.",
};
