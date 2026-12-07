import { getLocale, type Locale, LOCALE_NAMES, locales } from "@octavo/i18n/locale";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Menu, MenuRadioGroup, MenuRadioItem } from "@octavo/ui/menu";
import { Translate } from "@phosphor-icons/react";
import { changeLocale } from "#/lib/locale.ts";

/** Language choice for signed-out screens: kept in the cookie, and stored on the account at sign-up. */
export function LanguageMenu() {
  const current = getLocale();
  return (
    <Menu
      align="end"
      className="min-w-40"
      trigger={
        <Button variant="ghost" size="sm" aria-label={`${m.common_language()}: ${LOCALE_NAMES[current]}`}>
          <Translate size={16} />
          {LOCALE_NAMES[current]}
        </Button>
      }
    >
      <MenuRadioGroup
        value={current}
        onValueChange={(value) => void changeLocale(value as Locale, { account: false })}
      >
        {locales.map((locale) => (
          <MenuRadioItem key={locale} value={locale} lang={locale}>
            {LOCALE_NAMES[locale]}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </Menu>
  );
}
