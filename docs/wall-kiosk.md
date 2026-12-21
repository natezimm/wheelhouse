# Set up the wall display

How to turn a Raspberry Pi 5 and a touch monitor, or a tablet, into the kitchen wall: it opens straight into `/wall`, full screen, and stays there. This page was written before the hardware arrived, so nothing on it has been run on a real wall yet. Work through it on the real device, and fix this page in the same pull request as anything you find.

Either way, the wall looks after itself once it is up (see [How the wall shows it is healthy](#how-the-wall-shows-it-is-healthy)): it says on screen when it is offline or has stopped updating, it reloads itself for a new release, when stuck, and once a night at 3 am, and a parent's phone shows when it has stopped checking in.

- **Raspberry Pi and a touch monitor**: steps 1 to 5 below. The most reliable choice: it restarts the browser by itself and has no battery to wear out.
- **A tablet** (Android or iPad): [Use a tablet instead](#use-a-tablet-instead), then steps 3 to 5.

## What you need

- A Raspberry Pi 5 (4 GB is plenty) and the official 27 W USB-C power supply. Weaker supplies make the Pi throttle and limit USB power, and the touch screen runs over USB.
- A 1920 × 1080 touch monitor that takes HDMI for the picture and USB for touch, such as the ViewSonic TD2465 or Dell P2424HT.
- A micro HDMI to HDMI cable, a USB-A to USB-B (or USB-C) cable for touch, and a microSD card (32 GB or more) or an NVMe drive.
- A VESA wall mount and an outlet near it. The Pi can sit behind the monitor.

Set the instance's final domain before you pair. The sign-in cookie belongs to the domain it was issued on, so a domain change means pairing again ([Change an instance's domain](../deploy/README.md#change-an-instances-domain)).

## 1. Install the system

1. In Raspberry Pi Imager, choose **Raspberry Pi OS (64-bit)**, the version with the desktop, not Lite.
2. In its OS customisation, set a hostname (for example `wall`), a user that isn't `pi`, the Wi-Fi network, your time zone and locale, and turn on SSH with your public key only.
3. Boot the Pi with the monitor connected, then bring it up to date:

   ```bash
   sudo apt update && sudo apt full-upgrade -y && sudo reboot
   ```

4. In `sudo raspi-config`:
   - **System Options > Boot / Auto Login**: Desktop Autologin.
   - **Display Options > Screen Blanking**: No. The wall dims itself at night, so the system shouldn't blank the screen.

Current Raspberry Pi OS runs the labwc Wayland compositor, which is what the next step assumes. Run `echo $XDG_SESSION_TYPE` in a desktop terminal: it should print `wayland`.

## 2. Open the wall at login

Check what the browser is called on this release. Recent releases name it `chromium`, older ones `chromium-browser`:

```bash
command -v chromium chromium-browser
```

Create `~/.config/labwc/autostart` with the following, using the name the command printed and your family instance's address:

```bash
# Restart the browser if it ever exits, so the wall never sits on the desktop.
while true; do
  # Wait for the instance to answer, so a power cut that brings the Pi up before the Wi-Fi
  # (or the server) leaves the browser on the wall, not on its "can't be reached" page.
  until curl -fsS -o /dev/null --max-time 5 https://calendar.example.com/health; do sleep 5; done
  chromium \
    --kiosk \
    --noerrdialogs \
    --disable-infobars \
    --no-first-run \
    --disable-session-crashed-bubble \
    --password-store=basic \
    --check-for-update-interval=31536000 \
    https://calendar.example.com/wall
  sleep 5
done &
```

- `--kiosk` fills the screen and leaves no address bar or way out by touch.
- `--disable-session-crashed-bubble` and `--noerrdialogs` stop a power cut leaving a "Restore pages?" prompt over the wall.
- `--password-store=basic` keeps the system keyring from asking for a password after autologin.

Reboot. The wall should come up full screen showing its pairing code.

## 3. Pair it

1. On a parent's phone, open **Settings > Displays > Pair a display**.
2. Type the 6-digit code the wall shows. The wall loads the family's calendar within a few seconds.

The pairing lasts a year and renews each time the wall is used, so it doesn't run out on a wall that's on every day. **Settings > Displays** shows when each display was last seen. Removing a display there signs it out at once.

## 4. Check it before mounting

Go through this with the monitor on the desk, where it's easy to plug in a keyboard:

- [ ] Touch lands where you tap, including the corners. If it's off, check that the monitor's touch USB cable is plugged into the Pi.
- [ ] A finger can drag an event: hold it for a moment and it lifts.
- [ ] **Add event** opens the wall's own keyboard for the title, and no system keyboard pops up over it. If one does, turn off the on-screen keyboard in the Raspberry Pi desktop's settings.
- [ ] The mouse pointer is hidden, or at least goes away after a touch. Note here what it took.
- [ ] Left alone for ten minutes, the wall switches to today at a glance. Any touch brings the calendar back.
- [ ] The **Live** dot is green. Unplug the network for a minute and plug it back in: the wall shows Reconnecting, then recovers by itself.
- [ ] After pulling the power and plugging it back in, the wall returns to the calendar with no prompts and no pairing.
- [ ] At night it switches to the dark look and dims on its own (the family's Night mode setting in Settings).

## 5. Keep it running

- **Updates.** Run `sudo apt update && sudo apt full-upgrade` over SSH every month or so. Wheelhouse itself updates on its own: the wall picks up a new release the next time it loads the page.
- **The wall reloads itself.** It picks up a new release within about five minutes of it going out, reloads if its calendar has stopped updating while the server still answers, and reloads once a night at 3 am, each time only while nobody is in the middle of an edit. So nothing has to be done after a release.
- **A weekly restart** clears any memory the browser itself has built up over a week. Run `sudo crontab -e` and add:

  ```
  0 4 * * 0 /sbin/reboot
  ```

- **Screen off at night** (optional, not tried yet). The glance already dims during night hours. To turn the panel off, find the output's name with `wlr-randr` and add two cron entries for your user, such as `0 23 * * * WAYLAND_DISPLAY=wayland-0 wlr-randr --output HDMI-A-1 --off` and the same with `--on` for the morning. Check that a touch still wakes it, or the wall stays dark until morning.
- **When something's wrong**, see [When the wall looks wrong](#when-the-wall-looks-wrong) below; the [runbook](runbook.md) covers a wall that stops updating or says it's signed out. The wall also sends its errors to the API's log, tagged with its device id.

## Use a tablet instead

A 10 to 13 inch tablet on a wall mount with its charger plugged in works too, at the cost of a battery that ages from being charged all day (use a charger or setting that stops at 80 % if the tablet offers one). Wheelhouse lays out the wall for whatever size the screen is; a landscape tablet gets the same Week, Day and Month.

Set the instance's final domain before you pair, as for the Pi.

### Android

1. Update the tablet, and in **Settings > Display** turn screen timeout to the longest it offers.
2. Turn on **Developer options** (tap **Build number** seven times in **Settings > About tablet**) and, in them, **Stay awake**, so the screen never sleeps while charging.
3. In Chrome, open `https://calendar.example.com/wall`, then **⋮ > Add to home screen** (or **Install app**). The wall has its own home screen app: it opens `/wall` full screen, with no address bar.
4. Open Wheelhouse from the home screen and pair it (step 3 below).
5. Keep it there: turn on **App pinning** (**Settings > Security**, sometimes under **Other security settings**), open the wall, then pin it from the recent apps screen. Unpinning takes a long press of Back and Overview and, if you set one, the tablet's PIN.

A kiosk browser such as Fully Kiosk Browser does the same and more (start on boot, restart after a crash, a schedule to turn the screen off at night), with a one-time licence per device for some features. Set its start URL to the `/wall` address and pair inside it, since it keeps its own sign-in.

### iPad

1. Update the iPad, then in **Settings > Display & Brightness > Auto-Lock** choose **Never**.
2. In Safari, open `https://calendar.example.com/wall`, then **Share > Add to Home Screen**. Open Wheelhouse from the home screen and pair it there (step 3 below): iPadOS keeps a home screen app's sign-in apart from Safari's, so a pairing done in Safari doesn't carry over.
3. Turn on **Settings > Accessibility > Guided Access**, set a passcode, and under **Display Auto-Lock** choose **Never**. Open the wall from the home screen and triple-click the top (or Home) button to start Guided Access: the iPad then stays on the wall until someone triple-clicks and types the passcode.
4. If the iPad restarts, as after an update, start the home screen app and Guided Access again; iPadOS has no way to do that by itself.

### Check it

Go through [Check it before mounting](#4-check-it-before-mounting), leaving out the items about the mouse pointer and the system keyboard settings that are the Pi's. Then also check that, after the tablet's Wi-Fi is turned off for a minute and back on, the wall recovers by itself.

## How the wall shows it is healthy

A wall that nobody reloads has to say when it can't be trusted. All of this works on the Pi and on a tablet.

| What you see | What it means | What happens next |
| --- | --- | --- |
| A small green dot on the toolbar | Live: changes from phones appear within seconds. | Nothing to do. |
| **Reconnecting · showing 4:32 pm** | The live connection dropped. The events on screen are as they were at 4:32. | It retries every few seconds and catches up as soon as it's back. **Resync now** tries at once. |
| **Offline · showing 4:32 pm** (on the glance) | The wall itself has no network. | As above, once the network is back. |
| **Couldn't refresh · showing 4:32 pm** | The server answered with an error. | It tries again every 30 seconds. |
| **Not updated since 4:32 pm** | Nothing failed, but the calendar on screen stopped updating. | After 10 minutes, if the server still answers, the wall reloads itself. |
| **Google last synced 2:05 pm** | The wall is fine but the server has fallen behind Google, so changes made in Google Calendar aren't showing. | See the runbook's calendar sync section. Changes made on Wheelhouse still show. |
| **Google Calendar needs reconnecting** | Google stopped accepting the family's connection. | A parent connects again from **Settings** on their phone. |

The glance, which covers the toolbar after ten minutes alone, shows the same problems as a pill at the bottom, beside "Tap anywhere for the calendar".

A wall that has frozen or lost power can't say anything itself. Two things give it away: the clock on screen is wrong, and on a parent's phone **Settings > Displays** shows it in red as **Offline since** the last time it reached the server, about ten minutes after it stopped.

## When the wall looks wrong

| Problem | Fix |
| --- | --- |
| The clock is wrong or the screen doesn't react to touch | The browser froze. Pi: pull the power and plug it back in, or over SSH run `sudo reboot`. Tablet: close the app and open it again (end Guided Access or unpin first). |
| A pairing code shows instead of the calendar | The display was removed in Settings or its sign-in is gone. Pair it again from **Settings > Displays > Pair a display**. |
| "This site can't be reached" | The browser started before the network or the server. Pi: the autostart waits for the server, so check it has the `until curl` line. Tablet: reload, or close and open the app. |
| **Offline since** in Settings, but the wall looks fine | The wall can't reach the server, so its calendar is going stale: check its Wi-Fi. If the clock is also stuck, it froze; see the first row. |
| Desktop or a "Restore pages?" prompt over the wall (Pi) | Check the flags in the autostart file, then reboot. |
| Every display is offline | The server is down: see the [runbook](runbook.md). |

