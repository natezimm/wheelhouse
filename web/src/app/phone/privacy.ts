import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../shared/icon';

/**
 * What Wheelhouse does with Google data, at /privacy. Google asks for this page before it lets
 * the family's OAuth app keep a Calendar token, and it is open to anyone, signed in or not.
 */
@Component({
  selector: 'app-privacy',
  imports: [Icon, RouterLink],
  template: `
    <header>
      <a class="back" routerLink="/" aria-label="Back to the calendar">
        <app-icon name="chevron-left" />
      </a>
      <h1>Privacy</h1>
    </header>

    <article class="card">
      <p>
        Wheelhouse is a family calendar for a wall display and the family's phones. Each Wheelhouse is run by one family for
        itself, on a server it controls. This page explains what it does with data from Google.
      </p>

      <h2>Signing in</h2>
      <p>
        Parents sign in with their own Google accounts. Wheelhouse reads only the account's name, email address and Google's
        id for it, to know which parent is signing in. Only addresses the family has listed can sign in.
      </p>

      <h2>The family's calendars</h2>
      <p>
        A parent connects one Google account that holds the family's calendars and chooses which of its calendars to show.
        Wheelhouse then reads those calendars and their events (titles, times, places and whether they repeat) and keeps a
        copy on the family's server so the wall and the phones can show them. When a parent adds or changes an event in
        Wheelhouse, it writes that change to the same calendar in Google.
      </p>
      <p>
        To keep the calendars up to date with nobody signed in, Wheelhouse keeps the token Google issues for that account. It
        is stored encrypted and is never sent to the wall or the phones.
      </p>

      <h2>Who sees it</h2>
      <p>
        Only people the family lets in: its parents, and the wall displays a parent has paired. Wheelhouse does not sell
        Google data or share or show it to anyone else, except as described under Describe it and Ask below, uses it for nothing but
        showing and editing the family's own calendar, and has no ads or analytics.
      </p>
      <p>
        Wheelhouse's use and transfer of information received from Google APIs adheres to the
        <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>,
        including the Limited Use requirements.
      </p>

      <h2>Other services</h2>
      <p>
        For the weather, Wheelhouse sends the family's location, rounded to about a kilometer, to Open-Meteo. When travel times are turned on, it sends that same rounded location and an event's place to Google's Routes API to work out the drive, and nothing else about the event. The default look's fonts come from this site; the other looks load
        their fonts from Google Fonts. A phone with reminders on gets them through its browser maker's push service (Google,
        Apple, Mozilla or Microsoft), encrypted so that only the phone can read the event's title, time and place.
      </p>

      <h2>Describe it and Ask</h2>
      <p>
        When they are turned on, typing a new event in plain words or asking a question about the calendar sends what you
        typed to Anthropic, which runs the Claude model that reads it, along with the family members' first names and today's
        date. Describe it sends no events. For a question, Wheelhouse also sends the events it reads to answer it, from the
        days you asked about or that match what you asked: their titles, places, times and whose they are. It never sends
        their notes or anyone's email address, and a private event goes only as "Busy". Anthropic does not use this to train
        its models, and Wheelhouse uses the model only to answer you there and then.
      </p>
      <p>
        The model never changes the calendar. Describe it fills in the editor and Ask only reads, so nothing is saved until
        you press Save. Both are on in the public demo and off unless a family chooses them.
      </p>

      <h2>Removing it</h2>
      <p>
        A parent can disconnect Google in Settings. Wheelhouse then tells Google to withdraw its access and deletes the token
        and its copy of the calendars. The calendars themselves stay in Google, untouched. Access can also be removed from the
        Google account at <a href="https://myaccount.google.com/connections">myaccount.google.com/connections</a>.
      </p>

      <h2>The demo</h2>
      <p>
        The public demo shows a made-up family. It never connects to Google, and each visitor's copy is deleted within a day.
        Describe it and Ask are on there, so what a visitor types into them goes to Anthropic as described above.
      </p>
    </article>
  `,
  styles: `
    :host {
      box-sizing: border-box;
      min-height: 100vh;
      padding: var(--space-8) var(--space-8) var(--space-9);
      display: flex;
      flex-direction: column;
      gap: var(--space-7);
      max-width: 720px;
      margin: 0 auto;
    }

    header {
      display: flex;
      align-items: center;
      gap: var(--space-4);
    }

    h1 {
      margin: 0;
      font-family: var(--font-display);
      font-size: var(--text-5xl);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
      letter-spacing: -0.02em;
    }

    .back {
      width: 44px;
      height: 44px;
      border-radius: 50%;
      border: 1px solid var(--line);
      background: var(--surface);
      color: var(--ink);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    article {
      gap: var(--space-5);
      font-size: var(--text-base);
      line-height: 1.5;
    }

    h2 {
      margin: var(--space-4) 0 0;
      font-family: var(--font-display);
      font-size: var(--text-xl);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
    }

    p {
      margin: 0;
    }

    a {
      color: var(--accent);
    }
  `,
})
export class Privacy {}
