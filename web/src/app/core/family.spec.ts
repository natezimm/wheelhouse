import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { marlowes } from '../testing/marlowes';
import { FamilyStore, REJOIN_RETRY_MS, refusalMessage } from './family';
import { SessionStore } from './session';

describe('FamilyStore', () => {
  let store: FamilyStore;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    store = TestBed.inject(FamilyStore);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.match((r) => r.url === '/api/calendar/countdowns');
    http.verify();
  });

  it('has no members while loading', () => {
    expect(store.state()).toEqual({ status: 'loading' });
    expect(store.members()).toEqual([]);
  });

  it('holds the family and its members once loaded', () => {
    store.load();
    http.expectOne('/api/family').flush(marlowes);

    expect(store.state()).toEqual({ status: 'ready', family: marlowes });
    expect(store.members().map((member) => member.displayName)).toEqual(['Ben', 'Tess', 'Milo']);
  });

  it('shares a read already under way', () => {
    store.load();
    store.load();
    http.expectOne('/api/family').flush(marlowes);

    store.load();
    http.expectOne('/api/family').flush(marlowes);
  });

  it('reads again once the first screen has opened without taking the startup read', () => {
    store.prefetch();
    http.expectOne('/api/family').flush(marlowes);
    store.endPrefetch();

    store.load();
    http.expectOne('/api/family').flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(store.state()).toEqual({ status: 'private' });
  });

  it('gives the startup read to the first screen that asks, and reads again for later ones', () => {
    store.prefetch();
    http.expectOne('/api/family').flush(marlowes);

    store.load();
    http.expectNone('/api/family');
    expect(store.state()).toEqual({ status: 'ready', family: marlowes });

    store.load();
    http.expectOne('/api/family').flush(marlowes);
  });

  it('is private when the server answers 401', () => {
    store.load();
    http.expectOne('/api/family').flush(null, { status: 401, statusText: 'Unauthorized' });

    expect(store.state()).toEqual({ status: 'private' });
    expect(store.members()).toEqual([]);
  });

  it('is unavailable on any other failure', () => {
    store.load();
    http.expectOne('/api/family').flush(null, { status: 500, statusText: 'Server Error' });

    expect(store.state()).toEqual({ status: 'unavailable' });
  });

  describe('on the demo', () => {
    const tick = () => new Promise((resolve) => setTimeout(resolve));
    const fresh = { ...marlowes, id: 'fresh-copy' };

    beforeEach(async () => {
      const starting = TestBed.inject(SessionStore).start();
      http.expectOne('/api/session').flush({ mode: 'Demo', signedIn: false });
      await tick();
      http.expectOne({ method: 'POST', url: '/api/demo/visit' }).flush(null);
      await starting;
      store.load();
      http.expectOne('/api/family').flush(marlowes);
    });

    it('gives a visitor whose copy is gone a fresh one, keeping the old on screen meanwhile', async () => {
      store.refresh();
      http.expectOne('/api/family').flush(null, { status: 401, statusText: 'Unauthorized' });
      expect(store.state()).toEqual({ status: 'ready', family: marlowes });

      await tick();
      http.expectOne({ method: 'POST', url: '/api/demo/visit' }).flush(null);
      await tick();
      http.expectOne('/api/family').flush(fresh);

      expect(store.state()).toEqual({ status: 'ready', family: fresh });
    });

    it('checks in once when several reads find the sign-in gone', async () => {
      store.refresh();
      store.refresh();
      for (const read of http.match('/api/family')) read.flush(null, { status: 401, statusText: 'Unauthorized' });

      await tick();
      http.expectOne({ method: 'POST', url: '/api/demo/visit' }).flush(null);
      await tick();
      http.expectOne('/api/family').flush(fresh);
      expect(store.family()?.id).toBe('fresh-copy');
    });

    it('lets the demo say it could not start when checking in again fails', async () => {
      store.refresh();
      http.expectOne('/api/family').flush(null, { status: 401, statusText: 'Unauthorized' });
      await tick();
      http.expectOne({ method: 'POST', url: '/api/demo/visit' }).flush(null, { status: 403, statusText: 'Forbidden' });
      await tick();

      expect(store.state()).toEqual({ status: 'private' });
      expect(TestBed.inject(SessionStore).demoUnavailable()).toBe('failed');
    });

    describe('when the tab is in the background', () => {
      const showPage = (state: 'hidden' | 'visible') => {
        Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      };
      afterEach(() => showPage('visible'));

      // A phone wakes a background tab now and then and freezes it again mid-request; a check-in
      // spent then fails, and the visitor came back days later to "could not start".
      it('waits until the page is on screen before checking in again', async () => {
        showPage('hidden');
        store.refresh();
        http.expectOne('/api/family').flush(null, { status: 401, statusText: 'Unauthorized' });
        await tick();
        http.expectNone('/api/demo/visit');

        showPage('visible');
        await tick();
        http.expectOne({ method: 'POST', url: '/api/demo/visit' }).flush(null);
        await tick();
        http.expectOne('/api/family').flush(fresh);
        expect(store.family()?.id).toBe('fresh-copy');
      });
    });

    it('tries again by itself when the page comes back after checking in again failed', async () => {
      store.refresh();
      http.expectOne('/api/family').flush(null, { status: 401, statusText: 'Unauthorized' });
      await tick();
      http.expectOne({ method: 'POST', url: '/api/demo/visit' }).flush(null, { status: 403, statusText: 'Forbidden' });
      await tick();
      expect(TestBed.inject(SessionStore).demoUnavailable()).toBe('failed');

      window.dispatchEvent(new Event('online'));
      await tick();
      http.expectOne({ method: 'POST', url: '/api/demo/visit' }).flush(null);
      await tick();
      http.expectOne('/api/family').flush(fresh);

      expect(store.state()).toEqual({ status: 'ready', family: fresh });
      expect(TestBed.inject(SessionStore).demoUnavailable()).toBeNull();
    });

    it('keeps trying on a timer while the page stays open', async () => {
      store.refresh();
      http.expectOne('/api/family').flush(null, { status: 401, statusText: 'Unauthorized' });
      await tick();
      vi.useFakeTimers();
      try {
        http.expectOne({ method: 'POST', url: '/api/demo/visit' }).flush(null, { status: 403, statusText: 'Forbidden' });
        await vi.advanceTimersByTimeAsync(0);
        http.expectNone('/api/demo/visit');

        await vi.advanceTimersByTimeAsync(REJOIN_RETRY_MS);
        http.expectOne({ method: 'POST', url: '/api/demo/visit' }).flush(null);
        await vi.advanceTimersByTimeAsync(0);
        http.expectOne('/api/family').flush(fresh);
        expect(store.family()?.id).toBe('fresh-copy');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('checks a demo visitor in again when the demo could not start at first', async () => {
    const tick = () => new Promise((resolve) => setTimeout(resolve));
    const starting = TestBed.inject(SessionStore).start();
    http.expectOne('/api/session').flush({ mode: 'Demo', signedIn: false });
    await tick();
    http.expectOne({ method: 'POST', url: '/api/demo/visit' }).flush(null, { status: 403, statusText: 'Forbidden' });
    await starting;

    store.prefetch();
    http.expectOne('/api/family').flush(null, { status: 401, statusText: 'Unauthorized' });
    await tick();
    http.expectOne({ method: 'POST', url: '/api/demo/visit' }).flush(null);
    await tick();
    http.expectOne('/api/family').flush(marlowes);

    expect(store.state()).toEqual({ status: 'ready', family: marlowes });
    expect(TestBed.inject(SessionStore).isDemo()).toBe(true);
  });

  describe('once loaded', () => {
    const names = () => store.members().map((member) => member.displayName);

    beforeEach(() => {
      store.load();
      http.expectOne('/api/family').flush(marlowes);
    });

    it('replaces the family when settings are saved', () => {
      const { id, members, ...settings } = marlowes;
      const renamed = { ...marlowes, name: 'The Marlowe Crew' };

      store.saveSettings({ ...settings, name: 'The Marlowe Crew' }).subscribe();
      const request = http.expectOne({ method: 'PUT', url: '/api/family' });
      expect(request.request.body).toEqual({ ...settings, name: 'The Marlowe Crew' });
      request.flush(renamed);

      expect(store.state()).toEqual({ status: 'ready', family: renamed });
    });

    it('adds a new member at the end', () => {
      const ada = { id: 'm4', displayName: 'Ada', color: '#7243B8', initial: 'A', role: 'Kid' } as const;

      store.addMember({ displayName: 'Ada', color: '#7243B8', role: 'Kid' }).subscribe();
      http.expectOne({ method: 'POST', url: '/api/family/members' }).flush(ada);

      expect(names()).toEqual(['Ben', 'Tess', 'Milo', 'Ada']);
    });

    it('swaps in an updated member without moving them', () => {
      const miles = { ...marlowes.members[2], displayName: 'Miles' };

      store.updateMember('m3', { displayName: 'Miles', color: '#137A6D', role: 'Kid' }).subscribe();
      http.expectOne({ method: 'PUT', url: '/api/family/members/m3' }).flush(miles);

      expect(names()).toEqual(['Ben', 'Tess', 'Miles']);
    });

    it('drops a removed member', () => {
      store.removeMember('m3').subscribe();
      http.expectOne({ method: 'DELETE', url: '/api/family/members/m3' }).flush(null);

      expect(names()).toEqual(['Ben', 'Tess']);
    });

    it('changes nothing when the server refuses', () => {
      let failed = false;

      store.removeMember('m1').subscribe({ error: () => (failed = true) });
      http
        .expectOne({ method: 'DELETE', url: '/api/family/members/m1' })
        .flush({ errors: { role: ['A family needs at least one parent.'] } }, { status: 400, statusText: 'Bad Request' });

      expect(failed).toBe(true);
      expect(names()).toEqual(['Ben', 'Tess', 'Milo']);
    });

    it('takes a check-in that answers with a newer family', () => {
      store.refresh();
      http.expectOne('/api/family').flush({ ...marlowes, theme: 'Groovy' });

      expect(store.family()?.theme).toBe('Groovy');
    });

    it('ignores a check-in that started before a change was accepted', () => {
      store.refresh();
      store.saveTheme('Bold', 'AtNight').subscribe();
      http.expectOne({ method: 'PUT', url: '/api/family/theme' }).flush({ ...marlowes, theme: 'Bold' });
      http.expectOne({ method: 'GET', url: '/api/family' }).flush(marlowes);

      expect(store.family()?.theme).toBe('Bold');
    });
  });
});

describe('refusalMessage', () => {
  it("uses the server's first message", () => {
    const error = new HttpErrorResponse({
      status: 400,
      error: { errors: { role: ['A family needs at least one parent.'] } },
    });

    expect(refusalMessage(error, 'fallback')).toBe('A family needs at least one parent.');
  });

  it('falls back when the server gave none', () => {
    expect(refusalMessage(new HttpErrorResponse({ status: 500 }), 'fallback')).toBe('fallback');
    expect(refusalMessage(new Error('offline'), 'fallback')).toBe('fallback');
  });
});
