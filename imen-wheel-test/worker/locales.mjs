import {wheelLanguage} from '../wheel-language.mjs';

// Keep the order page, wheel artwork and confirmation email on the same catalog.
export function prizeName(award, language) {
  const {copy} = wheelLanguage(language);
  const name = copy['prize' + award.sector] ?? award.label;
  return [name, award.variantLabel].filter(Boolean).join(' · ');
}
