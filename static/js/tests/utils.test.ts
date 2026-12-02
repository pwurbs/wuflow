import { describe, it, expect, vi, beforeEach, afterEach, assert } from 'vitest';
import {
  byId, bySelector, escapeHtml, debounce, getUserInitials,
  countCodepoints, countUtf8Bytes, canArchive,
  errorMessage, showNotification, showConfirm,
  updateDateInputStyle, initCharCounter,
  getUnusedColor,
  getDeadlineStatus, getTaskDeadlineStatus, getEffectiveDeadlineInfo,
  promptAdminPasswordConfirmation,
  guardSubmit, onGuardedSubmit, confirmDiscard, markBusy,
  isErrorToastShown, showLoadFailure, setAriaDisabled, containsTarget, sortByName,
  localISODate, todayISO, parseISODate, addDaysISO, formatISODate, createOption,
  dateYearAccepted,
} from '../utils.ts';
import { makeIssue, makeRelease, makeTask, makeUserRef } from './fixtures.ts';

describe('getDeadlineStatus', () => {
  it('returns not-late for missing deadline', () => {
    expect(getDeadlineStatus(makeIssue()).late).toBe(false);
  });

  it('flags past deadlines as Overdue', () => {
    const res = getDeadlineStatus(makeIssue({ deadline: '2000-01-01' }));
    expect(res).toEqual({ late: true, reason: 'Overdue!' });
  });

  it('flags deadline after the release date', () => {
    const res = getDeadlineStatus(makeIssue({
      deadline: '2999-12-31',
      release: makeRelease({ release_date: '2999-01-01' }),
    }));
    expect(res).toEqual({ late: true, reason: 'Past release date!' });
  });

  it('returns not-late for a future deadline before the release date', () => {
    const res = getDeadlineStatus(makeIssue({
      deadline: '2999-01-01',
      release: makeRelease({ release_date: '2999-12-31' }),
    }));
    expect(res.late).toBe(false);
  });

  describe('on the boundary days (today is 2026-11-20, late in the evening)', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 10, 20, 23, 30));
    });
    afterEach(() => vi.useRealTimers());

    it('a deadline today is not overdue, one yesterday is', () => {
      expect(getDeadlineStatus(makeIssue({ deadline: '2026-11-20' })).late).toBe(false);
      expect(getDeadlineStatus(makeIssue({ deadline: '2026-11-19' }))).toEqual({ late: true, reason: 'Overdue!' });
    });

    it('a deadline on the release date is not past it, one a day later is', () => {
      const release = makeRelease({ release_date: '2026-12-01' });
      expect(getDeadlineStatus(makeIssue({ deadline: '2026-12-01', release })).late).toBe(false);
      expect(getDeadlineStatus(makeIssue({ deadline: '2026-12-02', release }))).toEqual({ late: true, reason: 'Past release date!' });
    });

    it('a task deadline today is not overdue, one on the issue deadline is not after it', () => {
      expect(getTaskDeadlineStatus(makeTask({ deadline: '2026-11-20' }), makeIssue({ deadline: '2026-11-25' })).late).toBe(false);
      expect(getTaskDeadlineStatus(makeTask({ deadline: '2026-11-25' }), makeIssue({ deadline: '2026-11-25' })).late).toBe(false);
      expect(getTaskDeadlineStatus(makeTask({ deadline: '2026-11-26' }), makeIssue({ deadline: '2026-11-25' })))
        .toEqual({ late: true, reason: 'After issue deadline!' });
    });
  });
});

describe('getTaskDeadlineStatus', () => {
  it('returns not-late when no task deadline is set', () => {
    expect(getTaskDeadlineStatus(makeTask({ deadline: null }), makeIssue()).late).toBe(false);
  });

  it('flags a past task deadline as Overdue', () => {
    expect(getTaskDeadlineStatus(makeTask({ deadline: '2000-01-01' }), makeIssue())).toEqual({
      late: true,
      reason: 'Overdue!',
    });
  });

  it('flags a task deadline after the issue deadline', () => {
    const res = getTaskDeadlineStatus(makeTask({ deadline: '2999-12-31' }), makeIssue({ deadline: '2999-01-01' }));
    expect(res).toEqual({ late: true, reason: 'After issue deadline!' });
  });

  it('falls back to release date when issue has no deadline', () => {
    const res = getTaskDeadlineStatus(makeTask({ deadline: '2999-12-31' }), makeIssue({
      release: makeRelease({ release_date: '2999-01-01' }),
    }));
    expect(res).toEqual({ late: true, reason: 'Past release date!' });
  });

  it.each([
    ['overdue', '2000-01-01', makeIssue()],
    ['after the issue deadline', '2999-12-31', makeIssue({ deadline: '2999-01-01' })],
    ['after the release date', '2999-12-31', makeIssue({ release: makeRelease({ release_date: '2999-01-01' }) })],
  ])('returns not-late for a done task whose deadline is %s', (_case, deadline, issue) => {
    expect(getTaskDeadlineStatus(makeTask({ deadline, done: false }), issue).late).toBe(true);
    expect(getTaskDeadlineStatus(makeTask({ deadline, done: true }), issue)).toEqual({ late: false });
  });

  it('returns not-late for a task deadline within bounds', () => {
    const res = getTaskDeadlineStatus(makeTask({ deadline: '2999-06-01' }), makeIssue({ deadline: '2999-12-31' }));
    expect(res.late).toBe(false);
  });
});

describe('getEffectiveDeadlineInfo', () => {
  it('returns null if no deadline in issue or tasks', () => {
    const issue = makeIssue({ id: 1, tasks: [] });
    expect(getEffectiveDeadlineInfo(issue)).toBeNull();
  });

  it('returns issue deadline if no tasks', () => {
    const issue = makeIssue({ id: 1, deadline: '2023-10-15', tasks: [] });
    expect(getEffectiveDeadlineInfo(issue)).toEqual({ date: '2023-10-15', isTask: false });
  });

  it('returns task deadline if issue has no deadline', () => {
    const issue = makeIssue({
      id: 1,
      tasks: [makeTask({ id: 1, deadline: '2023-10-12', done: false })]
    });
    expect(getEffectiveDeadlineInfo(issue)).toEqual({ date: '2023-10-12', isTask: true });
  });

  it('returns earliest deadline between issue and tasks', () => {
    const issue = makeIssue({
      id: 1,
      deadline: '2023-10-20',
      tasks: [
        makeTask({ id: 1, deadline: '2023-10-25', done: false }), // Later
        makeTask({ id: 2, deadline: '2023-10-18', done: false })  // Earliest
      ]
    });
    expect(getEffectiveDeadlineInfo(issue)).toEqual({ date: '2023-10-18', isTask: true });
  });

  it('ignores done tasks', () => {
    const issue = makeIssue({
      id: 1,
      deadline: '2023-10-20',
      tasks: [
        makeTask({ id: 1, deadline: '2023-10-10', done: true }) // Overdue but done
      ]
    });
    expect(getEffectiveDeadlineInfo(issue)).toEqual({ date: '2023-10-20', isTask: false });
  });
});

describe('byId', () => {
  beforeEach(() => {
    document.body.innerHTML = '<input id="field"><div id="box"></div>';
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('returns the element when it has the expected type', () => {
    const el = byId('field', HTMLInputElement);
    expect(el).toBe(document.getElementById('field'));
  });

  it('accepts a base type of the element', () => {
    expect(byId('field', HTMLElement)).toBe(document.getElementById('field'));
  });

  it('returns any element when no type is given', () => {
    expect(byId('box')).toBe(document.getElementById('box'));
  });

  it('throws when there is no element with the id', () => {
    expect(() => byId('missing', HTMLInputElement)).toThrow(new TypeError('#missing is missing'));
  });

  it('throws when the element has another type', () => {
    expect(() => byId('box', HTMLInputElement)).toThrow(new TypeError('#box is a HTMLDivElement, expected HTMLInputElement'));
  });
});

describe('bySelector', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div class="row"><input class="field"></div><div class="other"><input class="field"></div>';
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('returns the first match inside the given root, typed as Type', () => {
    const root = bySelector(document, '.other');
    const el = bySelector(root, '.field', HTMLInputElement);
    expect(el).toBe(document.querySelector('.other .field'));
  });

  it('throws when nothing in the root matches', () => {
    const root = bySelector(document, '.row');
    expect(() => bySelector(root, '.other')).toThrow(new TypeError('.other is missing'));
  });

  it('throws when the match has another type', () => {
    expect(() => bySelector(document, '.row', HTMLInputElement)).toThrow(new TypeError('.row is a HTMLDivElement, expected HTMLInputElement'));
  });
});

describe('containsTarget', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="box"><span id="inner"></span></div><div id="outside"></div>';
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('is true for the element itself and for an element inside it', () => {
    const box = byId('box');
    expect(containsTarget(box, box)).toBe(true);
    expect(containsTarget(box, byId('inner'))).toBe(true);
  });

  it('is false for an element outside it', () => {
    expect(containsTarget(byId('box'), byId('outside'))).toBe(false);
  });

  it('is false for no target and for a target that is not a node', () => {
    expect(containsTarget(byId('box'), null)).toBe(false);
    expect(containsTarget(byId('box'), globalThis.window)).toBe(false);
  });
});

describe('escapeHtml', () => {
  it('should return empty string for empty input', () => {
    expect(escapeHtml('')).toBe('');
  });

  it('should escape ampersand', () => {
    expect(escapeHtml('Tom & Jerry')).toBe('Tom &amp; Jerry');
  });

  it('should escape less than', () => {
    expect(escapeHtml('1 < 2')).toBe('1 &lt; 2');
  });

  it('should escape greater than', () => {
    expect(escapeHtml('2 > 1')).toBe('2 &gt; 1');
  });

  it('should escape double quotes', () => {
    expect(escapeHtml('Say "Hello"')).toBe('Say &quot;Hello&quot;');
  });

  it('should escape single quotes', () => {
    expect(escapeHtml("It's fine")).toBe('It&#039;s fine');
  });

  it('should escape all special characters together', () => {
    expect(escapeHtml('<script>alert("XSS")</script>'))
      .toBe('&lt;script&gt;alert(&quot;XSS&quot;)&lt;/script&gt;');
  });

  it('should handle text without special characters', () => {
    expect(escapeHtml('Hello World')).toBe('Hello World');
  });
});

describe('debounce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should delay function execution', () => {
    const func = vi.fn();
    const debounced = debounce(func, 100);

    debounced();
    expect(func).not.toHaveBeenCalled();

    vi.advanceTimersByTime(100);
    expect(func).toHaveBeenCalledTimes(1);
  });

  it('should only call function once for rapid calls', () => {
    const func = vi.fn();
    const debounced = debounce(func, 100);

    debounced();
    debounced();
    debounced();

    vi.advanceTimersByTime(100);
    expect(func).toHaveBeenCalledTimes(1);
  });

  it('should pass arguments to the debounced function', () => {
    const func = vi.fn();
    const debounced = debounce(func, 100);

    debounced('arg1', 'arg2');
    vi.advanceTimersByTime(100);

    expect(func).toHaveBeenCalledWith('arg1', 'arg2');
  });

  it('should reset timer on subsequent calls', () => {
    const func = vi.fn();
    const debounced = debounce(func, 100);

    debounced();
    vi.advanceTimersByTime(50);
    debounced(); // Reset timer
    vi.advanceTimersByTime(50);
    expect(func).not.toHaveBeenCalled();

    vi.advanceTimersByTime(50);
    expect(func).toHaveBeenCalledTimes(1);
  });

  it('should use latest arguments when timer resets', () => {
    const func = vi.fn();
    const debounced = debounce(func, 100);

    debounced('first');
    debounced('second');
    vi.advanceTimersByTime(100);

    expect(func).toHaveBeenCalledWith('second');
  });
});

describe('sortByName', () => {
  it('ignores case and accents and compares numbers by value', () => {
    const names = ['b', 'Ä', 'v1.10', 'a', 'v1.9', 'B'];
    expect(sortByName(names, n => n)).toEqual(['Ä', 'a', 'b', 'B', 'v1.9', 'v1.10']);
  });

  it('returns a new array and leaves the input unchanged', () => {
    const input = ['b', 'a'];
    expect(sortByName(input, n => n)).toEqual(['a', 'b']);
    expect(input).toEqual(['b', 'a']);
  });
});

describe('calendar dates', () => {
  afterEach(() => vi.useRealTimers());

  it('parseISODate returns local midnight of that day', () => {
    expect(parseISODate('2026-11-20')).toEqual(new Date(2026, 10, 20));
  });

  it('todayISO is the local day, also late in the evening', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 20, 23, 30));
    expect(todayISO()).toBe('2026-11-20');
    vi.setSystemTime(new Date(2026, 10, 21, 0, 30));
    expect(todayISO()).toBe('2026-11-21');
  });

  it.each([
    ['2026-11-20', 1, '2026-11-21'],
    ['2026-11-30', 1, '2026-12-01'],
    ['2026-12-31', 1, '2027-01-01'],
    ['2028-02-28', 1, '2028-02-29'],
    ['2026-03-27', 3, '2026-03-30'], // over the European switch to summer time
    ['2026-03-07', 2, '2026-03-09'], // over the US switch to summer time
    ['2026-11-01', -1, '2026-10-31'],
  ])('addDaysISO(%s, %i) is %s', (iso, days, expected) => {
    expect(addDaysISO(iso, days)).toBe(expected);
  });

  it('formatISODate shows the day itself, not the day before', () => {
    expect(formatISODate('2026-11-20', { day: 'numeric' })).toBe('20');
  });
});

describe('localISODate', () => {
  it('formats the local date as YYYY-MM-DD with zero padding', () => {
    expect(localISODate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(localISODate(new Date(2026, 11, 31, 0, 0))).toBe('2026-12-31');
  });
});

// The time zone reaches calendar dates only through the helpers above, so they are tested
// again west and east of UTC. Node applies a TZ set at runtime, and each test file runs in a
// process of its own (Vitest's default pool), so other files keep their zone.
describe.each([
  // A timestamp near midnight UTC and the local day it falls on, and the days around the switch
  // of summer time in that zone (the middle one has 25 or 23 hours).
  { tz: 'America/New_York', januaryOffset: 300, utcLate: '2026-11-20T03:00:00Z', localDay: '2026-11-19', switchDays: ['2026-10-31', '2026-11-01', '2026-11-02'] },
  { tz: 'Pacific/Auckland', januaryOffset: -780, utcLate: '2026-11-20T12:00:00Z', localDay: '2026-11-21', switchDays: ['2026-09-26', '2026-09-27', '2026-09-28'] },
])('calendar dates in $tz', ({ tz, januaryOffset, utcLate, localDay, switchDays }) => {
  let savedTZ: string | undefined;

  beforeEach(() => {
    savedTZ = process.env.TZ;
    process.env.TZ = tz;
  });

  afterEach(() => {
    if (savedTZ === undefined) delete process.env.TZ;
    else process.env.TZ = savedTZ;
    vi.useRealTimers();
  });

  it('the zone applies', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(tz);
    expect(new Date(2026, 0, 15).getTimezoneOffset()).toBe(januaryOffset);
  });

  it('todayISO is the local day, late in the evening and just after midnight', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 20, 23, 30));
    expect(todayISO()).toBe('2026-11-20');
    vi.setSystemTime(new Date(2026, 10, 21, 0, 30));
    expect(todayISO()).toBe('2026-11-21');
  });

  it('a deadline today is not overdue late in the evening, one yesterday is', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 20, 23, 30));
    expect(getDeadlineStatus(makeIssue({ deadline: '2026-11-20' })).late).toBe(false);
    expect(getDeadlineStatus(makeIssue({ deadline: '2026-11-19' }))).toEqual({ late: true, reason: 'Overdue!' });
  });

  it('parseISODate is local midnight of that day and formatISODate shows that day', () => {
    const d = parseISODate('2026-11-20');
    expect([d.getDate(), d.getHours()]).toEqual([20, 0]);
    expect(formatISODate('2026-11-20', { day: 'numeric' })).toBe('20');
  });

  it('addDaysISO counts calendar days over the switch of summer time', () => {
    const [before, day, after] = switchDays;
    expect([addDaysISO(before, 1), addDaysISO(before, 2), addDaysISO(after, -2)]).toEqual([day, after, before]);
  });

  it('localISODate of a timestamp is the day it falls on locally', () => {
    expect(localISODate(new Date(utcLate))).toBe(localDay);
  });
});

describe('createOption', () => {
  it('creates a dropdown option with the text as tooltip that calls onPick on click', () => {
    const onPick = vi.fn();
    const option = createOption('A long release name', onPick);
    expect(option.className).toBe('custom-option');
    expect(option.textContent).toBe('A long release name');
    expect(option.title).toBe('A long release name');
    option.click();
    expect(onPick).toHaveBeenCalledOnce();
    expect(onPick.mock.calls[0][0]).toBeInstanceOf(MouseEvent);
  });

  it('sets the text as text, not as HTML', () => {
    const option = createOption('<b>x</b>', () => {});
    expect(option.querySelector('b')).toBeNull();
    expect(option.textContent).toBe('<b>x</b>');
  });
});

describe('getUserInitials', () => {
  it('should return initials from first and last name', () => {
    const user = makeUserRef({ first_name: 'John', last_name: 'Doe' });
    expect(getUserInitials(user)).toBe('JD');
  });

  it('should return initials from email if name is missing', () => {
    const user = makeUserRef({ email: 'john.doe@example.com' });
    expect(getUserInitials(user)).toBe('JO');
  });

  it('should return ?? if user is null or undefined', () => {
    expect(getUserInitials(null)).toBe('??');
    expect(getUserInitials(undefined)).toBe('??');
  });

  it('should return ?? if both name and email are missing', () => {
    expect(getUserInitials(makeUserRef({ email: '' }))).toBe('??');
  });

  it('should handle single name part (only first name)', () => {
    // Implementation detail: current logic requires both first and last name for initials, 
    // otherwise falls back to email. If email missing -> ??
    // But wait, let's check implementation behavior:
    // if (user.first_name && user.last_name) ...
    const user = makeUserRef({ first_name: 'John', email: '' });
    expect(getUserInitials(user)).toBe('??');
  });
});

describe('countCodepoints', () => {
  it('should return 0 for empty string', () => {
    expect(countCodepoints('')).toBe(0);
  });

  it('should count ASCII characters', () => {
    expect(countCodepoints('hello')).toBe(5);
  });

  it('should count emoji as single codepoints', () => {
    expect(countCodepoints('😀')).toBe(1);
    expect(countCodepoints('🎉🎊')).toBe(2);
  });

  it('should count mixed ASCII and emoji correctly', () => {
    expect(countCodepoints('hi😀')).toBe(3);
  });

  it('should count unicode letters as single codepoints', () => {
    expect(countCodepoints('áéí')).toBe(3);
  });
});

describe('countUtf8Bytes', () => {
  it('should count UTF-8 bytes like the backend', () => {
    expect(countUtf8Bytes('')).toBe(0);
    expect(countUtf8Bytes('abc')).toBe(3);
    expect(countUtf8Bytes('ä')).toBe(2);
    expect(countUtf8Bytes('€')).toBe(3);
    expect(countUtf8Bytes('😀')).toBe(4);
  });
});

describe('canArchive', () => {
  it('should return allowed for issue with no tasks and no planned dates', () => {
    expect(canArchive(makeIssue()).allowed).toBe(true);
  });

  it('should return allowed when tasks array is empty', () => {
    expect(canArchive(makeIssue({ tasks: [] })).allowed).toBe(true);
  });

  it('should return allowed when planned_dates array is empty', () => {
    expect(canArchive(makeIssue({ planned_dates: [] })).allowed).toBe(true);
  });

  it('should return allowed when all tasks are done', () => {
    const result = canArchive(makeIssue({ tasks: [makeTask({ done: true }), makeTask({ done: true })] }));
    expect(result.allowed).toBe(true);
  });

  it('should return not allowed when any task is open', () => {
    const result = canArchive(makeIssue({ tasks: [makeTask({ done: true }), makeTask({ done: false })] }));
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('Issue has open tasks');
  });

  it('should return not allowed when issue has planned dates', () => {
    const result = canArchive(makeIssue({ planned_dates: ['2024-01-01'] }));
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('Issue has planned dates');
  });

  it('should report open tasks before planned dates', () => {
    const result = canArchive(makeIssue({ tasks: [makeTask({ done: false })], planned_dates: ['2024-01-01'] }));
    expect(result.reason).toBe('Issue has open tasks');
  });
});

describe('errorMessage', () => {
  it('returns the message of an Error', () => {
    expect(errorMessage(new TypeError('bad input'))).toBe('bad input');
  });

  it('turns any other thrown value into a string', () => {
    expect(errorMessage('plain text')).toBe('plain text');
    expect(errorMessage({ message: 'not an Error' })).toBe('[object Object]');
  });
});

describe('dateYearAccepted', () => {
  let toast: HTMLDivElement;

  beforeEach(() => {
    toast = document.createElement('div');
    toast.id = 'notification-toast';
    toast.classList.add('hidden');
    document.body.appendChild(toast);
  });

  afterEach(() => toast.remove());

  it.each([null, '', '2000-01-01', '2100-12-31'])('accepts %j without a notification', (iso) => {
    expect(dateYearAccepted(iso, 'Deadline')).toBe(true);
    expect(toast.classList.contains('hidden')).toBe(true);
  });

  it.each(['1999-12-31', '0202-11-20', '2101-01-01', '20026-11-20'])('rejects %s with an error notification', (iso) => {
    expect(dateYearAccepted(iso, 'Deadline')).toBe(false);
    expect(toast.textContent).toBe('Deadline year must be between 2000 and 2100.');
    expect(toast.classList.contains('error')).toBe(true);
  });
});

describe('showNotification', () => {
  let toast: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    toast = document.createElement('div');
    toast.id = 'notification-toast';
    toast.classList.add('hidden');
    document.body.appendChild(toast);
  });

  afterEach(() => {
    toast.remove();
    vi.useRealTimers();
  });

  it('should set the message text', () => {
    showNotification('Hello!');
    expect(toast.textContent).toBe('Hello!');
  });

  it('should remove hidden class and add type class', () => {
    showNotification('Test', 'error');
    expect(toast.classList.contains('hidden')).toBe(false);
    expect(toast.classList.contains('error')).toBe(true);
  });

  it('should default to success type', () => {
    showNotification('Test');
    expect(toast.classList.contains('success')).toBe(true);
  });

  it('should hide after 5000ms', () => {
    showNotification('Test');
    expect(toast.classList.contains('hidden')).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(toast.classList.contains('hidden')).toBe(true);
  });

  it('reports an error toast only while it is shown', () => {
    expect(isErrorToastShown()).toBe(false);
    showNotification('Saved');
    expect(isErrorToastShown()).toBe(false);
    showNotification('Failed', 'error');
    expect(isErrorToastShown()).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(isErrorToastShown()).toBe(false);
  });

  describe('showLoadFailure', () => {
    it('says what could not be loaded and why', () => {
      showLoadFailure('Project data', new Error('Internal server error'));
      expect(toast.textContent).toBe('Project data could not be loaded: Internal server error');
      expect(toast.classList.contains('error')).toBe(true);
    });

    it('replaces a success toast', () => {
      showNotification('Saved');
      showLoadFailure('Project data', new Error('x'));
      expect(isErrorToastShown()).toBe(true);
    });

    it('keeps an error on screen, and shows the next one after it is gone', () => {
      showNotification('The change was not saved', 'error');
      showLoadFailure('Project data', new Error('x'));
      expect(toast.textContent).toBe('The change was not saved');
      vi.advanceTimersByTime(5000);
      showLoadFailure('Project data', new Error('x'));
      expect(toast.textContent).toBe('Project data could not be loaded: x');
    });

    it('does not throw without a toast on the page', () => {
      toast.remove();
      expect(() => showLoadFailure('Project data', new Error('x'))).not.toThrow();
    });
  });

  it('should not hide before 5000ms', () => {
    showNotification('Test');
    vi.advanceTimersByTime(4999);
    expect(toast.classList.contains('hidden')).toBe(false);
  });

  it('should reset the hide timer on repeated calls', () => {
    showNotification('First');
    vi.advanceTimersByTime(3000);
    showNotification('Second');
    vi.advanceTimersByTime(4999);
    expect(toast.classList.contains('hidden')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(toast.classList.contains('hidden')).toBe(true);
  });

  it('should do nothing when toast element is absent', () => {
    toast.remove();
    expect(() => showNotification('Test')).not.toThrow();
    document.body.appendChild(toast); // restore for afterEach cleanup
  });
});

describe('showConfirm', () => {
  let modal: HTMLDivElement, titleEl: HTMLDivElement, messageEl: HTMLDivElement, okBtn: HTMLButtonElement, cancelBtn: HTMLButtonElement;

  beforeEach(() => {
    modal = document.createElement('div');
    modal.id = 'confirm-modal';
    modal.classList.add('hidden');

    titleEl = document.createElement('div');
    titleEl.id = 'confirm-title';

    messageEl = document.createElement('div');
    messageEl.id = 'confirm-message';

    okBtn = document.createElement('button');
    okBtn.id = 'confirm-ok-btn';
    okBtn.className = 'btn';

    cancelBtn = document.createElement('button');
    cancelBtn.id = 'confirm-cancel-btn';

    document.body.replaceChildren(modal, titleEl, messageEl, okBtn, cancelBtn);
  });

  it('cancels a still-open confirm when a new one replaces it, so one click answers only the new one', async () => {
    const first = showConfirm('First', 'M', 'Reload', 'Cancel');
    const second = showConfirm('Second', 'M', 'Reload', 'Cancel');
    expect(titleEl.textContent).toBe('Second');
    await expect(first).resolves.toBe(false);

    okBtn.click();
    await expect(second).resolves.toBe(true);
    expect(modal.classList.contains('hidden')).toBe(true);
  });

  it('should show the modal and populate content', () => {
    showConfirm('My Title', 'My Message', 'Yes', 'No');
    expect(modal.classList.contains('hidden')).toBe(false);
    expect(titleEl.textContent).toBe('My Title');
    expect(messageEl.textContent).toBe('My Message');
    expect(okBtn.textContent).toBe('Yes');
    expect(cancelBtn.textContent).toBe('No');
    okBtn.click();
  });

  it('should resolve true when OK is clicked', async () => {
    const promise = showConfirm('T', 'M');
    okBtn.click();
    expect(await promise).toBe(true);
  });

  it('should resolve false when Cancel is clicked', async () => {
    const promise = showConfirm('T', 'M');
    cancelBtn.click();
    expect(await promise).toBe(false);
  });

  it('should hide the modal after OK', async () => {
    const promise = showConfirm('T', 'M');
    okBtn.click();
    await promise;
    expect(modal.classList.contains('hidden')).toBe(true);
  });

  it('should hide the modal after Cancel', async () => {
    const promise = showConfirm('T', 'M');
    cancelBtn.click();
    await promise;
    expect(modal.classList.contains('hidden')).toBe(true);
  });

  it('should hide cancel button when cancelText is null', () => {
    showConfirm('T', 'M', 'OK', null);
    expect(cancelBtn.classList.contains('hidden')).toBe(true);
    okBtn.click();
  });

  it('should show cancel button when cancelText is provided', () => {
    cancelBtn.classList.add('hidden');
    showConfirm('T', 'M', 'OK', 'Cancel');
    expect(cancelBtn.classList.contains('hidden')).toBe(false);
    okBtn.click();
  });

  it('should apply the specified okType class', () => {
    showConfirm('T', 'M', 'OK', 'Cancel', 'primary');
    expect(okBtn.classList.contains('primary')).toBe(true);
    okBtn.click();
  });

  it('should default okType to danger', () => {
    showConfirm('T', 'M');
    expect(okBtn.classList.contains('danger')).toBe(true);
    okBtn.click();
  });

  it('should remove event listeners after resolution so second click has no effect', async () => {
    const promise = showConfirm('T', 'M');
    okBtn.click();
    await promise;

    // Re-open and confirm only one resolution per open
    const promise2 = showConfirm('T', 'M');
    okBtn.click();
    expect(await promise2).toBe(true);
  });
});

describe('confirmDiscard', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="confirm-modal" class="hidden">
        <div id="confirm-title"></div><div id="confirm-message"></div>
        <button id="confirm-ok-btn"></button><button id="confirm-cancel-btn"></button>
      </div>`;
  });

  it('discards unchanged text without asking', async () => {
    expect(await confirmDiscard(false)).toBe(true);
    expect(byId('confirm-modal').classList.contains('hidden')).toBe(true);
  });

  it('asks before discarding changed text and follows the answer', async () => {
    const discard = confirmDiscard(true);
    await Promise.resolve();
    expect(byId('confirm-message').textContent).toBe('Discard changes?');
    byId('confirm-cancel-btn').click(); // Keep editing
    expect(await discard).toBe(false);

    const second = confirmDiscard(true);
    await Promise.resolve();
    byId('confirm-ok-btn').click(); // Discard
    expect(await second).toBe(true);
  });
});

describe('guardSubmit', () => {
  let field: HTMLDivElement, input: HTMLTextAreaElement;

  beforeEach(() => {
    field = document.createElement('div');
    input = document.createElement('textarea');
    field.appendChild(input);
  });

  it('runs a repeated call while the first is in flight only once, sharing its result', async () => {
    const { promise: pendingSave, resolve: resolveSave } = Promise.withResolvers<string>();
    const fn = vi.fn(() => pendingSave);
    const submit = guardSubmit(fn, { field });

    const first = submit();
    const second = submit();
    resolveSave('saved');

    expect(await first).toBe('saved');
    expect(await second).toBe('saved');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('runs again once the previous call has settled', async () => {
    const fn = vi.fn().mockResolvedValue(undefined);
    const submit = guardSubmit(fn);
    await submit();
    await submit();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  const keydown = (key: string) => {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    input.dispatchEvent(e);
    return e;
  };
  const beforeinput = () => {
    const e = new InputEvent('beforeinput', { bubbles: true, cancelable: true });
    input.dispatchEvent(e);
    return e;
  };

  it('marks the field busy only while the call runs', async () => {
    const { promise: pendingSave, resolve: resolveSave } = Promise.withResolvers<void>();
    const submit = guardSubmit(() => pendingSave, { field });

    const running = submit();
    expect(field.getAttribute('aria-busy')).toBe('true');

    resolveSave();
    await running;
    expect(field.hasAttribute('aria-busy')).toBe(false);
  });

  it('ignores typing and keys inside the field while busy, except Tab', async () => {
    const onKey = vi.fn();
    input.addEventListener('keydown', onKey);
    const { promise: pendingSave, resolve: resolveSave } = Promise.withResolvers<void>();
    const running = guardSubmit(() => pendingSave, { field })();

    expect(beforeinput().defaultPrevented).toBe(true);
    expect(keydown('Escape').defaultPrevented).toBe(true);
    expect(keydown('Enter').defaultPrevented).toBe(true);
    expect(onKey).not.toHaveBeenCalled();
    expect(keydown('Tab').defaultPrevented).toBe(false);
    expect(onKey).toHaveBeenCalledTimes(1);

    resolveSave();
    await running;
    expect(beforeinput().defaultPrevented).toBe(false);
    expect(keydown('Escape').defaultPrevented).toBe(false);
    expect(onKey).toHaveBeenCalledTimes(2);
  });

  it('frees the field after a failed call and passes the error on', async () => {
    const submit = guardSubmit(() => Promise.reject(new Error('boom')), { field });
    await expect(submit()).rejects.toThrow('boom');
    expect(field.hasAttribute('aria-busy')).toBe(false);
    expect(beforeinput().defaultPrevented).toBe(false);
  });

  it('leaves the input\'s readOnly alone, which editors use for their edit mode', async () => {
    input.readOnly = true;
    const { promise: pendingSave, resolve: resolveSave } = Promise.withResolvers<void>();
    const running = guardSubmit(() => pendingSave, { field })();
    input.readOnly = false; // e.g. the save left read mode
    resolveSave();
    await running;
    expect(input.readOnly).toBe(false);
  });
});

describe('setAriaDisabled', () => {
  it('sets aria-disabled="true" and removes it again', () => {
    const el = document.createElement('div');
    setAriaDisabled(el, true);
    expect(el.getAttribute('aria-disabled')).toBe('true');
    setAriaDisabled(el, false);
    expect(el.hasAttribute('aria-disabled')).toBe(false);
  });
});

describe('markBusy', () => {
  it('keeps the field busy until the last of overlapping saves settles', async () => {
    const field = document.createElement('div');
    const { promise: pendingFirst, resolve: answerFirst } = Promise.withResolvers<string>();
    const { promise: pendingSecond, resolve: answerSecond } = Promise.withResolvers<string>();
    const first = markBusy(field, () => pendingFirst);
    const second = markBusy(field, () => pendingSecond);
    expect(field.getAttribute('aria-busy')).toBe('true');

    answerFirst('a');
    expect(await first).toBe('a');
    expect(field.getAttribute('aria-busy')).toBe('true');

    answerSecond('b');
    expect(await second).toBe('b');
    expect(field.hasAttribute('aria-busy')).toBe(false);
  });

  it('ignores key releases except Tab while busy, so Space cannot click a button', async () => {
    const field = document.createElement('div');
    const { promise: pendingFinish, resolve: finish } = Promise.withResolvers<void>();
    const save = markBusy(field, () => pendingFinish);

    const space = new KeyboardEvent('keyup', { key: ' ', cancelable: true });
    const tab = new KeyboardEvent('keyup', { key: 'Tab', cancelable: true });
    field.dispatchEvent(space);
    field.dispatchEvent(tab);
    expect(space.defaultPrevented).toBe(true);
    expect(tab.defaultPrevented).toBe(false);

    finish();
    await save;
    const after = new KeyboardEvent('keyup', { key: ' ', cancelable: true });
    field.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  it('runs the save without a field and frees the field after a failure', async () => {
    expect(await markBusy(null, async () => 'saved')).toBe('saved');
    const field = document.createElement('div');
    await expect(markBusy(field, () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(field.hasAttribute('aria-busy')).toBe(false);
  });
});

describe('onGuardedSubmit', () => {
  let form: HTMLFormElement, button: HTMLButtonElement;

  beforeEach(() => {
    form = document.createElement('form');
    button = document.createElement('button');
    button.type = 'submit';
    form.appendChild(button);
  });

  it('prevents the page submit and saves a repeated submit only once, with the whole form busy', async () => {
    const { promise: pendingSave, resolve: resolveSave } = Promise.withResolvers<void>();
    const fn = vi.fn(() => pendingSave);
    onGuardedSubmit(form, fn);

    const first = new Event('submit', { cancelable: true });
    form.dispatchEvent(first);
    form.dispatchEvent(new Event('submit', { cancelable: true }));

    expect(first.defaultPrevented).toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(form.getAttribute('aria-busy')).toBe('true');

    resolveSave();
    await vi.waitFor(() => expect(form.hasAttribute('aria-busy')).toBe(false));
  });
});

describe('promptAdminPasswordConfirmation', () => {
  let modal: HTMLDivElement, titleEl: HTMLHeadingElement, messageEl: HTMLParagraphElement, form: HTMLFormElement,
    input: HTMLInputElement, errorDiv: HTMLDivElement, okBtn: HTMLButtonElement, cancelBtn: HTMLButtonElement;

  beforeEach(() => {
    modal = document.createElement('div');
    modal.id = 'admin-confirm-modal';
    modal.classList.add('hidden');

    titleEl = document.createElement('h2');
    titleEl.id = 'admin-confirm-title';

    messageEl = document.createElement('p');
    messageEl.id = 'admin-confirm-message';

    input = document.createElement('input');
    input.type = 'password';
    input.id = 'admin-confirm-password';

    errorDiv = document.createElement('div');
    errorDiv.id = 'admin-confirm-error';
    errorDiv.classList.add('hidden');

    okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.id = 'admin-confirm-ok-btn';
    okBtn.className = 'btn';

    cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.id = 'admin-confirm-cancel-btn';

    form = document.createElement('form');
    form.id = 'admin-confirm-form';
    form.append(input, errorDiv, okBtn, cancelBtn);

    document.body.append(modal, titleEl, messageEl, form);
  });

  afterEach(() => {
    [modal, titleEl, messageEl, form].forEach(el => el.remove());
  });

  it('shows the modal and populates title, message and button text', () => {
    const onConfirm = vi.fn();
    promptAdminPasswordConfirmation('My Title', 'My Message', onConfirm, 'Delete', 'danger');
    expect(modal.classList.contains('hidden')).toBe(false);
    expect(titleEl.textContent).toBe('My Title');
    expect(messageEl.textContent).toBe('My Message');
    expect(okBtn.textContent).toBe('Delete');
    expect(okBtn.classList.contains('danger')).toBe(true);
    cancelBtn.click();
  });

  it('shows an inline error and does not call onConfirm when the password is empty', async () => {
    const onConfirm = vi.fn();
    promptAdminPasswordConfirmation('T', 'M', onConfirm);
    input.value = '';
    okBtn.click();
    await Promise.resolve();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(errorDiv.textContent).toBe('Password is required.');
    expect(errorDiv.classList.contains('hidden')).toBe(false);
    expect(modal.classList.contains('hidden')).toBe(false);
    cancelBtn.click();
  });

  it('resolves true and hides the modal when onConfirm succeeds', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const promise = promptAdminPasswordConfirmation('T', 'M', onConfirm);
    input.value = 'CorrectPass123!';
    okBtn.click();
    expect(await promise).toBe(true);
    expect(onConfirm).toHaveBeenCalledWith('CorrectPass123!');
    expect(modal.classList.contains('hidden')).toBe(true);
  });

  it('resolves false and hides the modal when Cancel is clicked', async () => {
    const onConfirm = vi.fn();
    const promise = promptAdminPasswordConfirmation('T', 'M', onConfirm);
    cancelBtn.click();
    expect(await promise).toBe(false);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(modal.classList.contains('hidden')).toBe(true);
  });

  it('shows the rejection message inline and keeps the modal open when onConfirm fails, then lets the user retry', async () => {
    const onConfirm = vi.fn()
      .mockRejectedValueOnce(new Error('admin password confirmation required'))
      .mockResolvedValueOnce(undefined);
    const promise = promptAdminPasswordConfirmation('T', 'M', onConfirm);

    input.value = 'WrongPass123!';
    okBtn.click();
    await new Promise(process.nextTick);

    // Still open, showing the server's rejection message, ready for retry
    expect(modal.classList.contains('hidden')).toBe(false);
    expect(errorDiv.textContent).toBe('admin password confirmation required');
    expect(errorDiv.classList.contains('hidden')).toBe(false);

    // Retry with the correct password succeeds without recreating the dialog
    input.value = 'CorrectPass123!';
    okBtn.click();
    expect(await promise).toBe(true);
    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(onConfirm).toHaveBeenNthCalledWith(2, 'CorrectPass123!');
    expect(modal.classList.contains('hidden')).toBe(true);
  });

  it('submits when Enter is pressed in the password input', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const promise = promptAdminPasswordConfirmation('T', 'M', onConfirm);
    input.value = 'CorrectPass123!';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(await promise).toBe(true);
  });

  it('runs the protected action only once when Enter is pressed again while it is in flight', async () => {
    const { promise: pendingConfirm, resolve: resolveConfirm } = Promise.withResolvers<void>();
    const onConfirm = vi.fn(() => pendingConfirm);
    const promise = promptAdminPasswordConfirmation('T', 'M', onConfirm);
    input.value = 'CorrectPass123!';

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(form.getAttribute('aria-busy')).toBe('true');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    okBtn.click();

    resolveConfirm();
    expect(await promise).toBe(true);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(form.hasAttribute('aria-busy')).toBe(false);
  });

  it('defaults okText to Confirm and okType to danger', () => {
    const onConfirm = vi.fn();
    promptAdminPasswordConfirmation('T', 'M', onConfirm);
    expect(okBtn.textContent).toBe('Confirm');
    expect(okBtn.classList.contains('danger')).toBe(true);
    cancelBtn.click();
  });

  it('removes event listeners after resolution so a stale click has no effect', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const promise = promptAdminPasswordConfirmation('T', 'M', onConfirm);
    input.value = 'CorrectPass123!';
    okBtn.click();
    await promise;

    const promise2 = promptAdminPasswordConfirmation('T', 'M', onConfirm);
    input.value = 'CorrectPass123!';
    okBtn.click();
    expect(await promise2).toBe(true);
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });
});

describe('updateDateInputStyle', () => {
  let input: HTMLInputElement;

  beforeEach(() => {
    input = document.createElement('input');
    input.type = 'date';
    document.body.appendChild(input);
  });

  afterEach(() => {
    input.remove();
  });

  it('should add has-value class when input has a value', () => {
    input.value = '2024-06-15';
    updateDateInputStyle(input);
    expect(input.classList.contains('has-value')).toBe(true);
  });

  it('should remove has-value class when input is empty', () => {
    input.classList.add('has-value');
    input.value = '';
    updateDateInputStyle(input);
    expect(input.classList.contains('has-value')).toBe(false);
  });

  it('should update display text and remove placeholder class when value is set', () => {
    const container = document.createElement('div');
    container.className = 'custom-date-input';
    const display = document.createElement('span');
    display.className = 'custom-date-display placeholder';
    container.appendChild(input);
    container.appendChild(display);
    document.body.appendChild(container);

    input.value = '2024-06-15';
    updateDateInputStyle(input);

    expect(display.textContent).not.toBe('');
    expect(display.classList.contains('placeholder')).toBe(false);

    container.remove();
  });

  it('should set display to the same placeholder for new-task-deadline when value is cleared', () => {
    const container = document.createElement('div');
    container.className = 'custom-date-input';
    const display = document.createElement('span');
    display.className = 'custom-date-display';
    input.id = 'new-task-deadline';
    container.appendChild(input);
    container.appendChild(display);
    document.body.appendChild(container);

    input.value = '';
    updateDateInputStyle(input);

    expect(display.textContent).toBe('Select date...');
    expect(display.classList.contains('placeholder')).toBe(true);

    container.remove();
  });

  it('should set display to "Select date..." for other inputs when value is cleared', () => {
    const container = document.createElement('div');
    container.className = 'custom-date-input';
    const display = document.createElement('span');
    display.className = 'custom-date-display';
    input.id = 'edit-task-deadline';
    container.appendChild(input);
    container.appendChild(display);
    document.body.appendChild(container);

    input.value = '';
    updateDateInputStyle(input);

    expect(display.textContent).toBe('Select date...');
    expect(display.classList.contains('placeholder')).toBe(true);

    container.remove();
  });

  it('should work without a container', () => {
    input.value = '2024-06-15';
    expect(() => updateDateInputStyle(input)).not.toThrow();
    expect(input.classList.contains('has-value')).toBe(true);
  });
});

describe('initCharCounter', () => {
  let wrapper: HTMLDivElement, input: HTMLInputElement;

  beforeEach(() => {
    wrapper = document.createElement('div');
    input = document.createElement('input');
    input.type = 'text';
    wrapper.appendChild(input);
    document.body.appendChild(wrapper);
  });

  afterEach(() => {
    wrapper.remove();
  });

  it('should insert a counter element after the input', () => {
    initCharCounter(input, 100);
    const counter = input.nextElementSibling;
    assert(counter);
    expect(counter).not.toBeNull();
    expect(counter.className).toContain('char-counter');
  });

  it('should apply a custom className when provided', () => {
    initCharCounter(input, 100, { className: 'my-counter' });
    const counter = input.nextElementSibling;
    assert(counter);
    expect(counter.classList.contains('char-counter')).toBe(true);
    expect(counter.classList.contains('my-counter')).toBe(true);
  });

  it('should return show and hide functions', () => {
    const result = initCharCounter(input, 100);
    expect(typeof result.show).toBe('function');
    expect(typeof result.hide).toBe('function');
  });

  it('should show counter and display count on focus', () => {
    initCharCounter(input, 100);
    const counter = input.nextElementSibling;
    assert(counter);
    input.value = 'hello';
    input.dispatchEvent(new Event('focus'));
    expect(counter.classList.contains('visible')).toBe(true);
    expect(counter.textContent).toBe('5/100');
  });

  it('should hide counter on blur', () => {
    initCharCounter(input, 100);
    const counter = input.nextElementSibling;
    assert(counter);
    input.dispatchEvent(new Event('focus'));
    input.dispatchEvent(new Event('blur'));
    expect(counter.classList.contains('visible')).toBe(false);
  });

  it('should update count on input event', () => {
    initCharCounter(input, 100);
    const counter = input.nextElementSibling;
    assert(counter);
    input.value = 'hi';
    input.dispatchEvent(new Event('input'));
    expect(counter.textContent).toBe('2/100');
  });

  it('should add at-limit class when count equals maxLength', () => {
    initCharCounter(input, 5);
    const counter = input.nextElementSibling;
    assert(counter);
    input.value = 'hello';
    input.dispatchEvent(new Event('input'));
    expect(counter.classList.contains('at-limit')).toBe(true);
  });

  it('should remove at-limit class when count is below maxLength', () => {
    initCharCounter(input, 5);
    const counter = input.nextElementSibling;
    assert(counter);
    counter.classList.add('at-limit');
    input.value = 'hi';
    input.dispatchEvent(new Event('input'));
    expect(counter.classList.contains('at-limit')).toBe(false);
  });

  it('should truncate text input that exceeds maxLength', () => {
    initCharCounter(input, 3);
    input.value = 'hello';
    input.dispatchEvent(new Event('input'));
    expect(input.value).toBe('hel');
  });

  it('should not add focus/blur listeners in manual mode', () => {
    initCharCounter(input, 100, { manual: true });
    const counter = input.nextElementSibling;
    assert(counter);
    input.dispatchEvent(new Event('focus'));
    expect(counter.classList.contains('visible')).toBe(false);
  });

  it('show() and hide() work correctly in manual mode', () => {
    const { show, hide } = initCharCounter(input, 100, { manual: true });
    const counter = input.nextElementSibling;
    assert(counter);
    show();
    expect(counter.classList.contains('visible')).toBe(true);
    hide();
    expect(counter.classList.contains('visible')).toBe(false);
  });

  it('should truncate multi-codepoint emoji correctly', () => {
    initCharCounter(input, 2);
    input.value = '😀😀😀'; // 3 emoji, limit is 2
    input.dispatchEvent(new Event('input'));
    expect([...input.value]).toHaveLength(2);
    expect(input.value).toBe('😀😀');
  });
});

const FULL_PALETTE = [
  '#EF5350', '#EC407A', '#AB47BC', '#7E57C2', '#5C6BC0',
  '#42A5F5', '#29B6F6', '#26C6DA', '#26A69A', '#66BB6A',
  '#9CCC65', '#D4E157', '#FFEE58', '#FFCA28', '#FFA726',
  '#FF7043', '#8D6E63', '#78909C'
];

describe('getUnusedColor', () => {
  it('returns a color not in the used list when unused colors exist', () => {
    const used = FULL_PALETTE.slice(0, 10);
    const result = getUnusedColor(used);
    expect(FULL_PALETTE).toContain(result);
    expect(used).not.toContain(result);
  });

  it('returns a color from the full palette when all colors are already used', () => {
    const result = getUnusedColor([...FULL_PALETTE]);
    expect(FULL_PALETTE).toContain(result);
  });

  it('returns a color from the full palette when usedColors is empty', () => {
    const result = getUnusedColor([]);
    expect(FULL_PALETTE).toContain(result);
  });
});
