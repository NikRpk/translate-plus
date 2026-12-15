# Translate+

A Chrome extension that translates the words on a page. It does not touch buttons, forms or scripts. You can switch it on and off without reloading.

## Install (Mac, Chrome)

1. Keep this extension folder in a permanent location (such as `~/Documents/coding/safe-translate`). Do not move or delete it. Chrome reads it from there.
2. Open Chrome. Type `chrome://extensions` in the address bar.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked**.
5. Pick the extension folder.
6. Click the puzzle icon in the toolbar. Click the pin next to Translate+.

If you change the files later, click the reload arrow on the extension card. Then reload the web page once.

## Use

- Click the icon, then the switch. Or press **Option+T**.
- **From**: the page language. "Detect language" works most of the time. Pick one if it guesses wrong.
- **To**: the language you want.
- The icon shows **...** (orange) while it translates and **ON** (green) when done.
- Switch off to get the original words back. No reload.
- Translation is **off by default**. Once you turn it on for a page, any newly opened pages with the same base URL stay translated for the current browser session, and everything resets to off when you close the browser.

Engine "On-device" is greyed out on this Mac. Your company's Chrome settings hide it. Only IT (Information Technology) can change that.

## Why it solves the problem

Chrome and Safari translate by rewriting the page itself. They replace parts of it. Buttons then lose their code, and a form or checkout stops working. Often you must reload to fix it. A reload can also break a multi-step form.

Translate+ changes only the text you read. It never replaces, moves or copies a button, link or field. The page code stays the same, so everything keeps working.

It also watches for new text. Menus and pop-ups that appear later are translated too. Switching off puts every original word back.

## Privacy risk

**Page text leaves your computer.** In the Online engine, each piece of text is sent to Google's translation server (`translate.googleapis.com`). Google gets the text and your internet address. Google may keep it. This uses a free, unofficial Google address. It has no contract and no privacy promise to you.

**What is sent:** words on the page, button labels and field hints. It does not send what you type in a field. It does not send passwords.

**What is not sent anywhere else:** the extension has no server of its own. It keeps only your settings and the list of sites you switched on, inside Chrome.

**The extension can read every page you open.** It needs this to translate. It could see private pages, like email, banking or work tools. The code is short and in the folder, so you can read it. Do not install a changed copy from anyone else.

### Safe use

- Do not switch it on for work tools, customer data, internal pages or anything marked private.
- Switch it off before you enter payment or personal details.
- Keep it on for public websites only, such as shops, news and travel.
- Check with IT (Information Technology) and your security team if this is a work Mac. Company rules may not allow the extension or sending text to Google.

## Limits

- Text inside images and PDFs is not translated.
- Short words can translate badly. Check a button before you pay or submit.
- Some pages that load inside other pages (frames) may stay untranslated.
- It was tested for syntax only, not on many sites yet.
