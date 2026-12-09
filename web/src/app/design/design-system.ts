import { Component, effect, inject, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MEMBER_COLORS, Theme } from '../core/family';
import { THEMES, ThemeService } from '../core/theme';
import { AvatarFace } from '../shared/avatar-face';
import { ICON_NAMES, Icon, IconSize } from '../shared/icon';
import { TouchKeyboard } from '../shared/touch-keyboard';

const COLORS: readonly { group: string; tokens: readonly { token: string; name: string; filter?: string }[] }[] = [
  {
    group: 'Surfaces',
    tokens: [
      { token: '--ground', name: 'Ground' },
      { token: '--surface', name: 'Surface' },
      { token: '--field', name: 'Field' },
      { token: '--track', name: 'Track' },
    ],
  },
  {
    group: 'Text',
    tokens: [
      { token: '--ink', name: 'Ink' },
      { token: '--muted', name: 'Muted' },
      { token: '--faint', name: 'Faint' },
      { token: '--line', name: 'Line' },
    ],
  },
  {
    group: 'Actions and states',
    tokens: [
      { token: '--primary', name: 'Primary' },
      { token: '--accent', name: 'Accent' },
      { token: '--danger', name: 'Danger' },
      { token: '--ok', name: 'OK' },
      { token: '--warn', name: 'Warn' },
    ],
  },
  {
    group: 'Calendar',
    tokens: [
      { token: '--now', name: 'Now' },
      { token: '--today-tint', name: 'Today' },
      { token: '--family', name: 'Whole family' },
      { token: '--live', name: 'Live' },
      { token: '--past-day', name: 'A past day' },
      // A finished event: a member's color through the filter that steps it back.
      { token: '--family', name: 'A finished event', filter: '--past-filter' },
    ],
  },
];

const TYPE = [
  ['--text-2xs', 10],
  ['--text-xs', 12],
  ['--text-sm', 13],
  ['--text-md', 14],
  ['--text-base', 15],
  ['--text-lg', 16],
  ['--text-xl', 18],
  ['--text-2xl', 20],
  ['--text-3xl', 22],
  ['--text-4xl', 24],
  ['--text-5xl', 30],
  ['--text-6xl', 40],
  ['--text-7xl', 64],
] as const;

const DISPLAY = [
  ['--display-sm', 48],
  ['--display-md', 80],
  ['--display-lg', 120],
] as const;

const SPACE = [2, 4, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64, 96].map((px, i) => ({ token: `--space-${i + 1}`, px }));

const RADII = ['--radius-xs', '--radius-sm', '--radius-md', '--radius-lg', '--radius-xl', '--pill'] as const;

const MOTION = [
  { token: '--motion-quick', use: 'Leaving, and small things such as a press' },
  { token: '--motion-base', use: 'Panels arriving, a view fading in' },
  { token: '--motion-slow', use: 'A week or month sliding in' },
  { token: '--ease-enter', use: 'Arriving: quick start, soft landing' },
  { token: '--ease-exit', use: 'Leaving: picks up speed' },
  { token: '--ease-move', use: 'Moving across the screen' },
] as const;

const PEOPLE = ['Ben', 'Clara', 'Theo', 'Ava', 'Milo', 'June', 'Sam', 'Nora'];
const EVENTS = ['Soccer practice', 'Piano', 'Dentist', 'Book club', 'Swim lesson', 'Art club', 'Call with Sam', 'Parent night'];
const TIMES = ['8:30 am', '10 am', '12:15 pm', '2 pm', '3:30 pm', '4:30 pm', '6 pm', '7:45 pm'];

/**
 * The design system at /design: every token, scale, icon and shared control, drawn in whichever
 * look is picked here, without changing the family's own. It reads nothing from the server, so it
 * is open to anyone, signed in or not, like /privacy.
 */
@Component({
  selector: 'app-design-system',
  imports: [AvatarFace, Icon, RouterLink, TouchKeyboard],
  host: {
    '[attr.data-theme]': 'look().toLowerCase()',
    '[attr.data-night]': "night() ? '' : null",
  },
  template: `
    <main class="page">
      <header>
        <a class="back" routerLink="/" aria-label="Back to the calendar"><app-icon name="chevron-left" /></a>
        <div class="title">
          <h1>Design system</h1>
          <p>The tokens, scales, icons and controls every Wheelhouse screen is built from.</p>
        </div>
      </header>

      <div class="controls">
        <div class="view-switch" role="group" aria-label="Look">
          @for (theme of themes; track theme.value) {
            <button type="button" [attr.aria-pressed]="theme.value === look()" (click)="pick(theme.value)">{{ theme.name }}</button>
          }
        </div>
        <button type="button" class="button night" [attr.aria-pressed]="night()" (click)="night.set(!night())">Night</button>
      </div>

      <section aria-labelledby="color">
        <h2 id="color">Color</h2>
        <p class="lead">Each look sets these, light and dark. Components never use a raw color.</p>
        @for (group of colors; track group.group) {
          <h3>{{ group.group }}</h3>
          <ul class="swatches">
            @for (color of group.tokens; track color.token) {
              <li>
                <span class="swatch" [style.background]="'var(' + color.token + ')'" [style.filter]="color.filter ? 'var(' + color.filter + ')' : null"></span>
                <span class="name">{{ color.name }}</span>
                <code>{{ color.filter ?? color.token }}</code>
              </li>
            }
          </ul>
        }
      </section>

      <section aria-labelledby="people">
        <h2 id="people">People</h2>
        <p class="lead">A member's color names them everywhere. Fills, rings, chips and times are mixed from it as each look says, so a look changes how a color is drawn but never its hue.</p>
        <ul class="people">
          @for (color of memberColors; track color.value; let i = $index) {
            <li [style.--member]="color.value">
              <span class="chip"><span class="avatar"><app-avatar-face [initial]="people[i][0]" /></span>{{ people[i] }}</span>
              <span class="event">
                <span class="time">{{ times[i] }}</span>
                <span class="event-title">{{ events[i] }}</span>
              </span>
              <code>{{ color.name }} {{ color.value }}</code>
            </li>
          }
        </ul>
      </section>

      <section aria-labelledby="type">
        <h2 id="type">Type</h2>
        <p class="lead">Small steps where interface text lives, larger jumps for headings, and display sizes for what the wall shows across a room. Times and counts use tabular figures.</p>
        <ul class="type">
          @for (step of type; track step[0]) {
            <li>
              <code>{{ step[0] }} · {{ step[1] }} px</code>
              <span class="sample" [style.font-size]="'var(' + step[0] + ')'">Soccer practice at 4:30</span>
            </li>
          }
        </ul>
        <ul class="type display">
          @for (step of display; track step[0]) {
            <li>
              <code>{{ step[0] }} · {{ step[1] }} px</code>
              <span class="sample clock" [style.font-size]="'var(' + step[0] + ')'">11:00</span>
            </li>
          }
        </ul>
      </section>

      <section aria-labelledby="space">
        <h2 id="space">Space and corners</h2>
        <p class="lead">Space moves in 2 px steps up to 12, then 4 px and wider. Corners come from each look, so Bold stays square and Classic tight.</p>
        <ul class="space">
          @for (step of space; track step.token) {
            <li>
              <code>{{ step.token }}</code>
              <span class="bar" [style.width]="'var(' + step.token + ')'"></span>
              <span class="px">{{ step.px }} px</span>
            </li>
          }
        </ul>
        <ul class="radii">
          @for (radius of radii; track radius) {
            <li>
              <span class="corner" [style.border-radius]="'var(' + radius + ')'"></span>
              <code>{{ radius }}</code>
            </li>
          }
        </ul>
      </section>

      <section aria-labelledby="icons">
        <h2 id="icons">Icons</h2>
        <p class="lead">One line drawing per idea on a 24-unit grid, in the text's color, stroked by the look.</p>
        <ul class="icons">
          @for (name of icons; track name) {
            <li><app-icon [name]="name" size="lg" /><code>{{ name }}</code></li>
          }
        </ul>
        <ul class="sizes">
          @for (size of sizes; track size) {
            <li><app-icon name="calendar" [size]="size" /><code>{{ size }}</code></li>
          }
        </ul>
      </section>

      <section aria-labelledby="controls">
        <h2 id="controls">Controls</h2>
        <p class="lead">Every button washes in its own text color under a mouse, more strongly while pressed. Phone targets are at least 44 px and the wall's 56 px.</p>
        <div class="row">
          <button type="button" class="button primary">Save</button>
          <button type="button" class="button">Cancel</button>
          <button type="button" class="button danger">Delete</button>
          <button type="button" class="button" disabled>Saving…</button>
        </div>
        <div class="row">
          <div class="view-switch" role="group" aria-label="View">
            <button type="button" aria-pressed="false">Day</button>
            <button type="button" aria-pressed="true">Week</button>
            <button type="button" aria-pressed="false">Month</button>
          </div>
          <button type="button" class="round" aria-label="Search"><app-icon name="search" /></button>
          <button type="button" class="round" aria-label="Add event"><app-icon name="plus" /></button>
        </div>
        <div class="card form">
          <label class="field">
            <span>Title</span>
            <input type="text" value="Soccer practice" />
          </label>
          <label class="field">
            <span>Repeat</span>
            <select>
              <option>Every week on Tuesday</option>
              <option>Does not repeat</option>
            </select>
          </label>
        </div>
        <p class="lead">The wall has no keyboard, so its editor draws one under the field being typed in.</p>
        <div class="card form keyboard-sample">
          <label class="field">
            <span>Title on the wall</span>
            <input #typed type="text" value="Swim lesson" />
          </label>
          <app-touch-keyboard [target]="typed" />
        </div>
      </section>

      <section aria-labelledby="states">
        <h2 id="states">States</h2>
        <p class="lead">A save still going dims its event. A read still going draws faint shapes where events usually are.</p>
        <div class="states">
          <div class="state">
            <span class="event" [style.--member]="memberColors[0].value"><span class="time">4:30 pm</span><span class="event-title">Saved</span></span>
            <span class="caption">Saved</span>
            <!-- Text on a dimmed event is meant to recede, so the sample carries none and says what it is below. -->
            <span class="event calendar-pending" [style.--member]="memberColors[0].value" aria-hidden="true"></span>
            <span class="caption">Saving: dimmed until the server accepts it</span>
          </div>
          <div class="state">
            <span class="skeleton shape" aria-hidden="true"></span>
            <span class="skeleton shape short" aria-hidden="true"></span>
            <span class="caption">Loading: faint shapes where events will be</span>
          </div>
        </div>
      </section>

      <section aria-labelledby="motion">
        <h2 id="motion">Motion</h2>
        <p class="lead">Everything moves on these timings. With reduced motion, panels fade and nothing travels.</p>
        <table>
          <tbody>
            @for (step of motion; track step.token) {
              <tr>
                <td><code>{{ step.token }}</code></td>
                <td>{{ step.use }}</td>
              </tr>
            }
          </tbody>
        </table>
        <div class="row">
          <button type="button" class="button" (click)="replay()">Play a panel arriving</button>
          @if (shown()) {
            <span class="panel" aria-hidden="true">Details</span>
          }
        </div>
      </section>
    </main>
  `,
  styles: `
    :host {
      display: block;
      min-height: 100vh;
      background: var(--ground);
      color: var(--ink);
      font-family: var(--font-body);
    }

    .page {
      box-sizing: border-box;
      max-width: 960px;
      margin: 0 auto;
      padding: var(--space-9) var(--space-8) var(--space-13);
      display: flex;
      flex-direction: column;
      gap: var(--space-11);
    }

    header {
      display: flex;
      align-items: flex-start;
      gap: var(--space-6);
    }

    .back,
    .round {
      flex-shrink: 0;
      width: 44px;
      height: 44px;
      border: var(--control-border);
      border-radius: 50%;
      background: var(--surface);
      box-shadow: var(--control-shadow);
      color: var(--ink);
      display: grid;
      place-items: center;
      cursor: pointer;
    }

    h1,
    h2 {
      margin: 0;
      font-family: var(--font-display);
      font-weight: var(--display-weight);
      font-variation-settings: var(--display-variation);
    }

    h1 {
      font-size: var(--text-6xl);
      line-height: 1.1;
    }

    .title p,
    .lead {
      margin: var(--space-3) 0 0;
      max-width: 60ch;
      font-size: var(--text-lg);
      color: var(--muted);
    }

    h2 {
      font-size: var(--text-5xl);
    }

    h3 {
      margin: var(--space-9) 0 var(--space-6);
      font-size: var(--text-md);
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
    }

    section {
      display: flex;
      flex-direction: column;
    }

    section > .lead {
      margin-bottom: var(--space-8);
    }

    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }

    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: var(--text-sm);
      color: var(--muted);
    }

    .controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-6);
    }

    .night[aria-pressed='true'] {
      background: var(--ink);
      color: var(--on-ink);
    }

    .swatches {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
      gap: var(--space-7);
    }

    .swatches li {
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
    }

    .swatch {
      height: 72px;
      margin-bottom: var(--space-3);
      border-radius: var(--radius-md);
      box-shadow: inset 0 0 0 1px var(--hairline);
    }

    .name {
      font-weight: 700;
    }

    .people {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
      gap: var(--space-8);
    }

    .people li {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--space-4);
    }

    .chip {
      height: 44px;
      padding: 0 var(--space-7) 0 var(--space-3);
      border: var(--chip-border);
      border-radius: var(--pill);
      background: var(--member-chip-bg);
      color: var(--member-chip-text);
      display: inline-flex;
      align-items: center;
      gap: var(--space-4);
      font-weight: 700;
    }

    .avatar {
      width: 32px;
      height: 32px;
      border: var(--avatar-border);
      border-radius: 50%;
      box-sizing: border-box;
      overflow: hidden;
      background: var(--member);
      color: var(--on-avatar);
      display: grid;
      place-items: center;
      font-size: var(--text-md);
      font-weight: 800;
    }

    .event {
      align-self: stretch;
      min-height: 64px;
      box-sizing: border-box;
      padding: var(--space-5) var(--space-6);
      border: var(--event-border);
      border-radius: var(--event-radius);
      background: var(--member-bg);
      box-shadow: var(--event-outline);
      color: var(--event-ink);
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
    }

    .event .time {
      font-variant-numeric: tabular-nums;
      font-size: var(--text-sm);
      font-weight: 700;
      color: var(--member-time);
    }

    .event-title {
      font-size: var(--text-lg);
      font-weight: 700;
    }

    .type li,
    .space li {
      display: grid;
      grid-template-columns: 190px minmax(0, 1fr);
      align-items: baseline;
      gap: var(--space-7);
      padding: var(--space-3) 0;
      border-bottom: 1px solid var(--hairline);
    }

    .sample {
      min-width: 0;
      overflow-wrap: anywhere;
      line-height: 1.15;
      font-weight: 600;
    }

    .display {
      margin-top: var(--space-9);
    }

    .clock {
      font-family: var(--font-time, var(--font-display));
      font-variant-numeric: tabular-nums;
      font-weight: 700;
      line-height: 1;
    }

    .space li {
      grid-template-columns: 190px auto minmax(0, 1fr);
      align-items: center;
    }

    .bar {
      height: 16px;
      border-radius: var(--radius-xs);
      background: var(--primary);
    }

    .px {
      font-variant-numeric: tabular-nums;
      font-size: var(--text-sm);
      color: var(--muted);
    }

    .radii {
      margin-top: var(--space-9);
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-9);
    }

    .radii li,
    .icons li,
    .sizes li {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--space-4);
    }

    .corner {
      width: 96px;
      height: 64px;
      border: var(--card-border);
      background: var(--surface);
      box-shadow: var(--card-shadow);
    }

    .icons {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
      gap: var(--space-7);
    }

    .icons li {
      padding: var(--space-7) var(--space-4);
      border-radius: var(--radius-md);
      background: var(--surface);
    }

    .sizes {
      margin-top: var(--space-9);
      display: flex;
      align-items: flex-end;
      gap: var(--space-10);
    }

    .row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-6);
      margin-bottom: var(--space-8);
    }

    .form {
      max-width: 420px;
    }

    /* The wall's keyboard needs a wall's width, so it gets the page's. */
    .keyboard-sample {
      max-width: none;
      margin-top: var(--space-6);
    }

    .states {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
      gap: var(--space-8);
    }

    .state {
      padding: var(--space-7);
      border-radius: var(--radius-lg);
      background: var(--surface);
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
    }

    .caption {
      margin-bottom: var(--space-4);
      font-size: var(--text-sm);
      color: var(--muted);
    }

    .shape {
      height: 64px;
      border-radius: var(--event-radius);
    }

    .shape.short {
      width: 70%;
    }

    table {
      margin-bottom: var(--space-8);
      border-collapse: collapse;
    }

    td {
      padding: var(--space-4) var(--space-9) var(--space-4) 0;
      border-bottom: 1px solid var(--hairline);
    }

    .panel {
      width: 200px;
      height: 96px;
      border-radius: var(--radius-lg);
      background: var(--surface);
      box-shadow: var(--dialog-shadow);
      display: grid;
      place-items: center;
      font-weight: 700;
      animation: motion-pop var(--motion-base) var(--ease-enter) both;
    }

    @media (prefers-reduced-motion: reduce) {
      .panel {
        animation-name: motion-fade;
      }
    }

    @media (max-width: 600px) {
      .type li,
      .space li {
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-2);
      }

      .space li {
        grid-template-columns: 130px auto minmax(0, 1fr);
      }

      h1 {
        font-size: var(--text-5xl);
      }
    }
  `,
})
export class DesignSystem {
  private readonly theme = inject(ThemeService);

  protected readonly themes = THEMES;
  protected readonly colors = COLORS;
  protected readonly memberColors = MEMBER_COLORS;
  protected readonly people = PEOPLE;
  protected readonly events = EVENTS;
  protected readonly times = TIMES;
  protected readonly type = TYPE;
  protected readonly display = DISPLAY;
  protected readonly space = SPACE;
  protected readonly radii = RADII;
  protected readonly motion = MOTION;
  protected readonly icons = ICON_NAMES;
  protected readonly sizes: readonly IconSize[] = ['sm', 'md', 'lg', 'xl'];

  /** The look drawn here, the family's until one is picked; picking one never saves it, nor does Night. */
  protected readonly look = linkedSignal<Theme>(() => this.theme.theme());
  /** Dark or not, starting as the family's screens are now. */
  protected readonly night = linkedSignal(() => this.theme.night());
  protected readonly shown = signal(true);

  constructor() {
    effect(() => this.theme.loadFonts(this.look()));
  }

  protected pick(look: Theme): void {
    this.look.set(look);
  }

  /** Shows the sample panel again, so its arrival can be watched. */
  protected replay(): void {
    this.shown.set(false);
    setTimeout(() => this.shown.set(true));
  }
}
