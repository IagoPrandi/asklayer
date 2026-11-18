import parsePhoneNumber, { getCountries, type CountryCode } from 'libphonenumber-js/min';

const countries = getCountries();
const countryNames = {
  en: new Intl.DisplayNames('en', { type: 'region' }),
  'pt-BR': new Intl.DisplayNames('pt-BR', { type: 'region' }),
};
const countryKey = (name: string) => name.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const countryCodes = new Map(countries.flatMap(code =>
  [code, countryNames.en.of(code)!, countryNames['pt-BR'].of(code)!].map(name => [countryKey(name), code] as const)));

export function countryOptions(language: keyof typeof countryNames): string[] {
  return countries.map(code => countryNames[language].of(code)!).sort(new Intl.Collator(language).compare);
}

export function countryCode(country: string): CountryCode | undefined {
  return countryCodes.get(countryKey(country));
}

export function whatsappCountry(destination: string | undefined): CountryCode | undefined {
  const number = /^([0-9]+)@s\.whatsapp\.net$/.exec(destination ?? '')?.[1];
  return number ? parsePhoneNumber(`+${number}`)?.country : undefined;
}

export function formatContactPhone(raw: string, country?: CountryCode): string {
  if (raw.length > 50 || /[\p{Cc}\p{Cf}]/u.test(raw)) return raw;
  const value = raw.trim();
  if (!/^\+?[0-9 ().-]+$/.test(value)) return raw;
  const number = parsePhoneNumber(value, { ...(country ? { defaultCountry: country } : {}), extract: false });
  if (!number?.isPossible()) return raw;
  return number.country === 'BR' ? `+55 ${number.formatNational()}` : number.formatInternational();
}

export function completeLinkedinAddress(raw: string): string {
  const value = raw.trim();
  return /^(?:www\.)?linkedin\.com\/in\//i.test(value) ? `https://${value}` : value;
}
