---
title: Appearance
description: Customize the logos, icon, colours and announcement banner of Seerr.
sidebar_position: 2
---

# Appearance

The Appearance page lets administrators change how Seerr looks: logos, the app icon, the accent colours and an announcement banner shown to users. You can find it in **Settings → Appearance**, directly after **General**. Only administrators can access this page.

Every item on the page has a **Restore default** button that returns it to the built-in value.

## Logos

There are two logos:

- **Full logo**: a horizontal logo used in the sidebar and in e-mail notifications.
- **Stacked logo**: a logo used on the login, setup and password reset pages.

Accepted formats are PNG, JPEG, WebP and SVG, with a maximum file size of 5 MB. SVG files that contain scripts, event handlers, `javascript:` links or character references (`&#…`) are rejected. SVG files with `<!ENTITY …>` declarations, which are common in Illustrator exports, are rejected as well. Re-export such a file as a plain SVG or as a PNG.

:::note
If Seerr runs behind a reverse proxy, the proxy may limit the size of request bodies (the nginx default is 1 MB). Allow at least 5 MB, otherwise logo uploads fail.
:::

## Icon

The icon is a single square image. Upload a PNG, JPEG or WebP image of at least 512 × 512 px, or an SVG. Seerr generates all the sizes it needs from this image in your browser when you upload it, so the server does not need to process the image:

- the favicon,
- the Apple touch icon,
- the Android and home-screen icons, including maskable icons,
- the small icon on the local login button.

While a custom icon is set, iOS start-up splash screens are hidden.

The name in the web app manifest follows the **Application Title** set in the General settings.

## Colours

- **Accent colour**: the main colour used by Seerr.
- **Gradient end colour**: the colour at the end of the gradient.

The colour you pick is used as the main shade, and lighter and darker shades are derived from it automatically. The series badge on title cards follows the gradient colour.

## Announcement

The announcement is a message shown at the top of every page. It is only shown to signed-in users and cannot be dismissed.

- The message can be up to 500 characters.
- It supports links, **bold** and *italic* text.
- Saving an empty message removes the announcement.

## Where the files are stored

Uploaded logos and icons are stored in the `branding` folder inside your Seerr config folder (`<config>/branding/`). They are included in backups of the config folder. See [Backups](/using-seerr/backups) for details on how to back up your instance.
