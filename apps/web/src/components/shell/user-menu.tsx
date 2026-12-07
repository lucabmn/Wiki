import { m } from "@octavo/i18n/messages";
import { Avatar } from "@octavo/ui/avatar";
import { cx } from "@octavo/ui/cx";
import { Menu, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator } from "@octavo/ui/menu";
import { CaretUpDown, SignOut, UserCircle } from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { authClient } from "#/lib/auth-client.ts";
import { applyTheme, getTheme, type Theme, THEMES } from "#/lib/theme.ts";

export const THEME_LABEL: Record<Theme, () => string> = {
  dark: m.shell_theme_dark,
  light: m.shell_theme_light,
  system: m.shell_theme_system,
};

export function UserMenu({
  name,
  email,
  image,
  compact,
}: {
  name: string;
  email: string;
  image: string | null;
  compact?: boolean;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [theme, setTheme] = useState<Theme>(getTheme);

  return (
    <Menu
      side="top"
      align="start"
      className="w-60"
      trigger={
        <button
          type="button"
          className={cx(
            "flex h-10 items-center gap-2.5 rounded-md text-left hover:bg-hover",
            compact ? "w-10 justify-center" : "w-full px-2",
          )}
          aria-label={m.shell_account_aria({ name })}
        >
          <Avatar name={name} src={image} size={24} />
          {compact ? null : (
            <>
              <span className="min-w-0 flex-1 truncate text-sm text-fg">{name}</span>
              <CaretUpDown size={14} className="text-subtle" />
            </>
          )}
        </button>
      }
    >
      <MenuLabel>{email}</MenuLabel>
      <MenuItem icon={<UserCircle size={16} />} onClick={() => void navigate({ to: "/settings/profile" })}>
        {m.settings_nav_profile()}
      </MenuItem>
      <MenuSeparator />
      <MenuLabel>{m.shell_theme()}</MenuLabel>
      <MenuRadioGroup
        value={theme}
        onValueChange={(value) => {
          const next = value as Theme;
          setTheme(next);
          applyTheme(next);
        }}
      >
        {THEMES.map((t) => (
          <MenuRadioItem key={t} value={t} closeOnClick={false}>
            {THEME_LABEL[t]()}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
      <MenuSeparator />
      <MenuItem
        icon={<SignOut size={16} />}
        onClick={async () => {
          await authClient.signOut();
          queryClient.clear();
          await navigate({ to: "/login" });
        }}
      >
        {m.shell_sign_out()}
      </MenuItem>
    </Menu>
  );
}
