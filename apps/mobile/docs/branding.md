# Branding

## 1. Colours

| Colour | Value | Where |
|---|---|---|
| Teal (brand, light mode) | `#005358`, white on it | env keys, launcher and splash background |
| Dark twin (dark mode) | `#64C3C3`, ink on it | `AppColors.darkPrimary` |
| Tint | `#E3F6F7` | `AppColors.accentTint` |
| Ink | `#0B2425` | `AppColors.ink` |

Tokens live in `lib/core/theme/app_theme.dart`. Widgets use
`Theme.of(context).colorScheme` or `AppColors`, never a hex value.
`test/core/theme/brand_contrast_test.dart` checks the contrast.

## 2. Texts and env keys

`assets/config/env.default` (gitignored, created from `.env.example`), or
`--dart-define=KEY=value` at build time:

| Key | Use |
|---|---|
| `APP_NAME` | in-app name (wordmark, task switcher) |
| `APP_PRIMARY_COLOR` | brand and action colour `"#RRGGBB"` (quoted: an unquoted # starts a comment) |
| `APP_SECONDARY_COLOR` | Material secondary colour in light mode |
| `SUPPORT_EMAIL`, `PRIVACY_EMAIL` | help and privacy screens |

The env keys do not change the native icon, the native splash, the dark twin
or the tint.

## 3. Logo files (`assets/brand/`)

| File | Use |
|---|---|
| `debvora-mark.svg` | the in-app mark, the only file bundled in the app |
| `debvora-logo-black.svg`, `debvora-logo-white.png` | full logo sources |
| `icon/` | sources for the launcher icons and the native splash |

In the app: `DebvoraMark`, `DebvoraWordmark` and `BrandLoader` in
`lib/core/components/logo/debvora_logo.dart`. The Flutter splash shows the
mark at 120 dp, the same size as the native splash.

## 4. Native identity: `package_rename_config.yaml`

Launcher label, Android `applicationId` and iOS bundle id. Apply with:

```bash
dart run package_rename
```

## 5. Launcher icon and splash

Settings are in `pubspec.yaml`. After changing a file in `assets/brand/icon/`:

```bash
dart run flutter_launcher_icons
dart run flutter_native_splash:create
```

Then read `git diff` on `styles.xml` and `Info.plist`.
