import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Icon, IconName } from './icon';

describe('Icon', () => {
  const names: IconName[] = [
    'alert', 'backspace', 'bell', 'calendar', 'calendar-empty', 'chevron-left', 'chevron-right', 'chevron-up', 'clock', 'close',
    'expand', 'hourglass', 'keyboard', 'lock', 'minus', 'notes', 'place', 'plus', 'refresh', 'repeat', 'search', 'settings', 'shift', 'sparkle',
  ];

  function draw(name: IconName, size?: 'sm' | 'lg') {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(Icon);
    fixture.componentRef.setInput('name', name);
    if (size) fixture.componentRef.setInput('size', size);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('draws every icon it names, each one differently', () => {
    const drawings = names.map((name) => {
      const svg = draw(name).querySelector('svg')!;
      expect(svg.children.length, name).toBeGreaterThan(0);
      TestBed.resetTestingModule();
      return svg.innerHTML;
    });
    expect(new Set(drawings).size).toBe(names.length);
  });

  it('is hidden from screen readers and takes the size asked for', () => {
    const host = draw('close', 'lg');
    expect(host.getAttribute('aria-hidden')).toBe('true');
    expect(host.classList).toContain('lg');
  });
});
