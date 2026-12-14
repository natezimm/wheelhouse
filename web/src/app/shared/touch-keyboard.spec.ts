import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TouchKeyboard } from './touch-keyboard';

@Component({
  imports: [TouchKeyboard],
  template: `<input #field type="text" maxlength="8" (input)="typed.set(field.value)" /><app-touch-keyboard [target]="field" (done)="done.set(true)" />`,
})
class Host {
  readonly typed = signal('');
  readonly done = signal(false);
}

describe('TouchKeyboard', () => {
  async function setUp() {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const key = (label: string) =>
      Array.from(root.querySelectorAll<HTMLButtonElement>('app-touch-keyboard button')).find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label)!;
    const press = async (...labels: string[]) => {
      for (const label of labels) {
        key(label).click();
        await fixture.whenStable();
      }
    };
    return { fixture, root, key, press, input: root.querySelector('input')! };
  }

  it('types through the field’s own input event, starting with a capital', async () => {
    const { fixture, press, key } = await setUp();
    expect(key('H')).toBeTruthy();
    await press('H', 'i', 'space');
    expect(fixture.componentInstance.typed()).toBe('Hi ');
  });

  it('deletes, switches to numbers and keeps to the field’s length', async () => {
    const { fixture, press } = await setUp();
    await press('S', 'w', 'i', 'm', 'Delete', 'Numbers and symbols', '4', '5', '6', '7', '8', '9');
    expect(fixture.componentInstance.typed()).toBe('Swi45678');
  });

  it('takes no focus from the field, and says when typing is done', async () => {
    const { fixture, root, input, press } = await setUp();
    input.focus();
    const down = new PointerEvent('pointerdown', { bubbles: true, cancelable: true });
    root.querySelector('app-touch-keyboard button')!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    await press('Done');
    expect(fixture.componentInstance.done()).toBe(true);
  });

  it('deletes a whole emoji, and offers a new line only in notes', async () => {
    const { fixture, input, press, key } = await setUp();
    expect(key('return')).toBeUndefined();
    input.value = 'Hi 👍🏽';
    input.setSelectionRange(input.value.length, input.value.length);
    await press('Delete');
    expect(fixture.componentInstance.typed()).toBe('Hi ');
  });
});

@Component({
  imports: [TouchKeyboard],
  template: `<textarea #field (input)="typed.set(field.value)"></textarea><app-touch-keyboard [target]="field" />`,
})
class NotesHost {
  readonly typed = signal('');
}

describe('TouchKeyboard in notes', () => {
  it('starts a new line, with a capital after it', async () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(NotesHost);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const key = (label: string) =>
      Array.from(root.querySelectorAll<HTMLButtonElement>('app-touch-keyboard button')).find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label);
    for (const label of ['O', 'k', 'return']) {
      key(label)!.click();
      await fixture.whenStable();
    }
    expect(fixture.componentInstance.typed()).toBe('Ok\n');
    expect(key('B')).toBeTruthy();
  });
});
