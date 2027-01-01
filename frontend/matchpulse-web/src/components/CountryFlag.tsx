const COUNTRY_ISO: Record<string, string> = {
  greece: "gr", england: "gb-eng", scotland: "gb-sct", wales: "gb-wls",
  "northern ireland": "gb-nir", ireland: "ie", spain: "es", italy: "it",
  germany: "de", france: "fr", portugal: "pt", netherlands: "nl",
  turkey: "tr", belgium: "be", austria: "at", switzerland: "ch",
  denmark: "dk", sweden: "se", norway: "no", finland: "fi", iceland: "is",
  poland: "pl", "czech republic": "cz", czechia: "cz", slovakia: "sk",
  hungary: "hu", romania: "ro", bulgaria: "bg", croatia: "hr", serbia: "rs",
  slovenia: "si", "bosnia and herzegovina": "ba", montenegro: "me",
  albania: "al", "north macedonia": "mk", cyprus: "cy", ukraine: "ua",
  russia: "ru", israel: "il", georgia: "ge", armenia: "am", azerbaijan: "az",
  kazakhstan: "kz", malta: "mt", luxembourg: "lu", estonia: "ee", latvia: "lv",
  lithuania: "lt", brazil: "br", argentina: "ar", uruguay: "uy", chile: "cl",
  colombia: "co", peru: "pe", ecuador: "ec", paraguay: "py", bolivia: "bo",
  venezuela: "ve", mexico: "mx", usa: "us", canada: "ca", "costa rica": "cr",
  jamaica: "jm", japan: "jp", "south korea": "kr", china: "cn",
  australia: "au", "new zealand": "nz", "saudi arabia": "sa", uae: "ae",
  "united arab emirates": "ae", qatar: "qa", bahrain: "bh", kuwait: "kw",
  oman: "om", jordan: "jo", iraq: "iq", iran: "ir", syria: "sy",
  india: "in", thailand: "th", indonesia: "id", bangladesh: "bd",
  egypt: "eg", morocco: "ma", tunisia: "tn", algeria: "dz", nigeria: "ng",
  ghana: "gh", senegal: "sn", tanzania: "tz", kenya: "ke",
  "south africa": "za", europe: "eu"
};

export function CountryFlag({ country, fallback = "🌐" }: { country: string; fallback?: string }) {
  const key = (country ?? "").replace(/-/g, " ").trim().toLowerCase();
  const iso = COUNTRY_ISO[key];
  if (!iso) {
    return <span aria-hidden="true">{fallback}</span>;
  }
  return (
    <img
      src={`https://flagcdn.com/w20/${iso}.png`}
      srcSet={`https://flagcdn.com/w40/${iso}.png 2x`}
      alt={country}
      width={18}
      height={13}
      loading="lazy"
      style={{ display: "inline-block", borderRadius: 2, objectFit: "cover", verticalAlign: "middle" }}
    />
  );
}
