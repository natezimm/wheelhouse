# Set up the wall display

How to turn a Raspberry Pi 5 and a touch monitor into the kitchen wall: it boots straight into `/wall`, full screen, and stays there. This page was written before the hardware arrived, so nothing on it has been run on a Pi yet. Work through it on the real device, and fix this page in the same pull request as anything you find.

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
- **A weekly restart** clears any memory the browser has built up over a week. Run `sudo crontab -e` and add:

  ```
  0 4 * * 0 /sbin/reboot
  ```

- **Screen off at night** (optional, not tried yet). The glance already dims during night hours. To turn the panel off completely, find the output's name with `wlr-randr` and add two cron entries for your user, such as `0 23 * * * WAYLAND_DISPLAY=wayland-0 wlr-randr --output HDMI-A-1 --off` and the same with `--on` for the morning. Check that a touch still wakes it, or the wall stays dark until morning.
- **When something's wrong**, the [runbook](runbook.md) covers a wall that stops updating or says it's signed out. The wall also sends its errors to the API's log, tagged with its device id.
