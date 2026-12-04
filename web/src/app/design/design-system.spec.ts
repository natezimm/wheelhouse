import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MEMBER_COLORS } from '../core/family';
import { ICON_NAMES } from '../shared/icon';
import { DesignSystem } from './design-system';

describe('DesignSystem', () => {
  async function open() {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(DesignSystem);
    await fixture.whenStable();
    return { fixture, host: fixture.nativeElement as HTMLElement };
  }

  it('shows every icon and every member color', async () => {
    const { host } = await open();
    expect(host.querySelectorAll('.icons li').length).toBe(ICON_NAMES.length);
    expect([...host.querySelectorAll('.icons code')].map((code) => code.textContent)).toEqual([...ICON_NAMES]);
    expect(host.querySelectorAll('.people li').length).toBe(MEMBER_COLORS.length);
  });

  it('draws the look picked here without saving it for the family', async () => {
    const { fixture, host } = await open();
    const http = TestBed.inject(HttpTestingController);
    expect(host.getAttribute('data-theme')).toBe('daylight');
    expect(host.hasAttribute('data-night')).toBe(false);

    const bold = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Look"] button')].find((b) => b.textContent === 'Bold')!;
    bold.click();
    host.querySelector<HTMLButtonElement>('.night')!.click();
    await fixture.whenStable();

    expect(host.getAttribute('data-theme')).toBe('bold');
    expect(host.hasAttribute('data-night')).toBe(true);
    expect(bold.getAttribute('aria-pressed')).toBe('true');
    http.expectNone((request) => request.method !== 'GET');
  });
});
