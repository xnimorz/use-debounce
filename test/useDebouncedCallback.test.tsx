import {
  render,
  renderHook,
  screen,
  act,
  fireEvent,
} from '@testing-library/react';
import { useEffect, useCallback, useRef } from 'react';
import * as React from 'react';
import useDebouncedCallback from '../src/useDebouncedCallback';
import { describe, it, expect, jest, beforeEach, test } from '@jest/globals';

describe('useDebouncedCallback', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  it('preserves the latest caller context on the trailing edge', () => {
    const contexts: unknown[] = [];
    const callback = jest.fn(function (this: unknown, value: string) {
      contexts.push(this);
      return value;
    });
    const { result } = renderHook(() => useDebouncedCallback(callback, 100));
    const first = { name: 'first' };
    const last = { name: 'last' };

    result.current.call(first, 'first value');
    result.current.call(last, 'last value');
    act(() => jest.runAllTimers());

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith('last value');
    expect(contexts).toEqual([last]);
  });

  it('preserves caller context and the return value on the leading edge', () => {
    const context = { value: 'leading value' };
    const callback = jest.fn(function (this: typeof context) {
      return this?.value;
    });
    const { result } = renderHook(() =>
      useDebouncedCallback(callback, 100, { leading: true, trailing: false })
    );

    expect(result.current.call(context)).toBe('leading value');
    act(() => jest.runAllTimers());
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it.each(['flush', 'cancel'] as const)(
    'respects the new wait after %s in StrictMode',
    (action) => {
      const callback = jest.fn((value: string) => value);
      const { result, rerender } = renderHook(
        (wait) => useDebouncedCallback(callback, wait),
        { initialProps: 100, wrapper: React.StrictMode }
      );

      result.current('first');
      const flushed = action === 'flush';
      const expected = flushed ? [['first']] : [];
      expect(result.current[action]()).toBe(flushed ? 'first' : undefined);
      expect(result.current.isPending()).toBe(false);
      expect(callback.mock.calls).toEqual(expected);

      rerender(1000);
      result.current('second');
      jest.advanceTimersByTime(100);
      expect(callback.mock.calls).toEqual(expected);
      expect(result.current.isPending()).toBe(true);
      jest.advanceTimersByTime(899);
      expect(callback.mock.calls).toEqual(expected);
      jest.advanceTimersByTime(1);
      expect(callback.mock.calls).toEqual([...expected, ['second']]);
      expect(result.current.isPending()).toBe(false);
      expect(jest.getTimerCount()).toBe(0);
    }
  );

  it.each(['flush', 'cancel'] as const)(
    'cancels the pending frame even when wait changes before %s',
    (action) => {
      const callback = jest.fn();
      const { result, rerender } = renderHook((wait?: number) =>
        useDebouncedCallback(callback, wait)
      );
      result.current();
      rerender(1000);
      result.current[action]();
      expect(callback).toHaveBeenCalledTimes(action === 'flush' ? 1 : 0);
      expect(jest.getTimerCount()).toBe(0);
    }
  );

  it('clears the replaced timer when maxWait is reached before timers run', () => {
    const callback = jest.fn();
    const { result } = renderHook(() =>
      useDebouncedCallback(callback, 100, { maxWait: 200 })
    );
    result.current('first');
    jest.setSystemTime(Date.now() + 200);
    result.current('second');
    expect(callback.mock.calls).toEqual([['second']]);
    result.current.flush();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('releases a fixed-wait timer when flushed repeatedly', () => {
    const fn = jest.fn();
    const { result } = renderHook(() => useDebouncedCallback(fn, 100));
    for (let i = 0; i < 100; ++i) {
      result.current(i);
      result.current.flush();
    }
    expect(fn).toHaveBeenCalledTimes(100);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('clears the timer before notifying synchronous renders on flush', () => {
    const pending: boolean[] = [];
    let readPending: () => boolean;
    const { result } = renderHook(() =>
      useDebouncedCallback(
        () => 42,
        100,
        { leading: true },
        () => {
          pending.push(readPending());
        }
      )
    );
    readPending = result.current.isPending;
    result.current();
    pending.length = 0;
    expect(result.current.flush()).toBe(42);
    expect(pending).toEqual([false]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('will call callback when timeout is called', () => {
    const callback = jest.fn();

    function Component() {
      const debounced = useDebouncedCallback(callback, 1000);
      debounced();
      return null;
    }
    render(<Component />);

    expect(callback.mock.calls.length).toBe(0);

    act(() => {
      jest.runAllTimers();
    });

    expect(callback.mock.calls.length).toBe(1);
  });

  it('will call leading callback immediately (but only once, as trailing is set to false)', () => {
    const callback = jest.fn();

    function Component() {
      const debounced = useDebouncedCallback(callback, 1000, {
        leading: true,
        trailing: false,
      });
      debounced();
      return null;
    }
    render(<Component />);

    expect(callback.mock.calls.length).toBe(1);

    act(() => {
      jest.runAllTimers();
    });

    expect(callback.mock.calls.length).toBe(1);
  });

  it('will call leading callback as well as next debounced call', () => {
    const callback = jest.fn();

    function Component() {
      const debounced = useDebouncedCallback(callback, 1000, { leading: true });
      debounced();
      debounced();
      return null;
    }
    render(<Component />);

    expect(callback.mock.calls.length).toBe(1);

    act(() => {
      jest.runAllTimers();
    });

    expect(callback.mock.calls.length).toBe(2);
  });

  it('will call three callbacks if no debounced callbacks are pending', () => {
    const callback = jest.fn();

    function Component() {
      const debounced = useDebouncedCallback(callback, 1000, { leading: true });
      debounced();
      debounced();
      setTimeout(() => {
        debounced();
      }, 1001);
      return null;
    }
    render(<Component />);

    expect(callback.mock.calls.length).toBe(1);

    act(() => {
      jest.advanceTimersByTime(1001);
    });

    expect(callback.mock.calls.length).toBe(3);
  });

  it('Subsequent calls to the debounced function `debounced.callback` return the result of the last func invocation.', () => {
    const callback = jest.fn(() => 42);

    let callbackCache;
    function Component() {
      const debounced = useDebouncedCallback(callback, 1000);
      callbackCache = debounced;
      return null;
    }
    render(<Component />);

    const result = callbackCache();
    expect(callback.mock.calls.length).toBe(0);
    expect(result).toBeUndefined();

    act(() => {
      jest.runAllTimers();
    });
    expect(callback.mock.calls.length).toBe(1);
    const subsequentResult = callbackCache();

    expect(callback.mock.calls.length).toBe(1);
    expect(subsequentResult).toBe(42);
  });

  it('will call a second leading callback if no debounced callbacks are pending with trailing false', () => {
    const callback = jest.fn();

    function Component() {
      const debounced = useDebouncedCallback(callback, 1000, {
        leading: true,
        trailing: false,
      });
      debounced();
      setTimeout(() => {
        debounced();
      }, 1001);
      return null;
    }
    render(<Component />);

    expect(callback.mock.calls.length).toBe(1);

    act(() => {
      jest.advanceTimersByTime(1001);
    });

    expect(callback.mock.calls.length).toBe(2);
  });

  it("won't call both on the leading edge and on the trailing edge if leading and trailing are set up to true and function call is only once", () => {
    const callback = jest.fn();

    function Component() {
      // trailing is true by default
      const debounced = useDebouncedCallback(callback, 1000, { leading: true });

      debounced();
      return null;
    }
    render(<Component />);

    expect(callback.mock.calls.length).toBe(1);

    act(() => {
      jest.runAllTimers();
    });

    expect(callback.mock.calls.length).toBe(1);
  });

  it('will call both on the leading edge and on the trailing edge if leading and trailing are set up to true and there are more than 1 function call', () => {
    const callback = jest.fn();

    function Component() {
      // trailing is true by default
      const debounced = useDebouncedCallback(callback, 1000, { leading: true });
      debounced();
      debounced();
      return null;
    }
    render(<Component />);

    expect(callback.mock.calls.length).toBe(1);

    act(() => {
      jest.runAllTimers();
    });

    expect(callback.mock.calls.length).toBe(2);
  });

  test.each`
    options                                              | _0   | _190 | _200 | _210 | _500
    ${{ leading: true, trailing: true }}                 | ${1} | ${1} | ${1} | ${1} | ${2}
    ${{ leading: true, trailing: false }}                | ${1} | ${1} | ${1} | ${1} | ${1}
    ${{ leading: false, trailing: true }}                | ${0} | ${0} | ${0} | ${0} | ${1}
    ${{ leading: false, trailing: false }}               | ${0} | ${0} | ${0} | ${0} | ${0}
    ${{ leading: true, trailing: true, maxWait: 190 }}   | ${1} | ${1} | ${2} | ${2} | ${3}
    ${{ leading: true, trailing: false, maxWait: 190 }}  | ${1} | ${1} | ${1} | ${2} | ${2}
    ${{ leading: false, trailing: true, maxWait: 190 }}  | ${0} | ${0} | ${1} | ${1} | ${2}
    ${{ leading: true, trailing: true, maxWait: 200 }}   | ${1} | ${1} | ${2} | ${2} | ${3}
    ${{ leading: true, trailing: false, maxWait: 200 }}  | ${1} | ${1} | ${1} | ${2} | ${2}
    ${{ leading: false, trailing: true, maxWait: 200 }}  | ${0} | ${0} | ${1} | ${1} | ${2}
    ${{ leading: false, trailing: false, maxWait: 200 }} | ${0} | ${0} | ${0} | ${0} | ${0}
    ${{ leading: true, trailing: true, maxWait: 210 }}   | ${1} | ${1} | ${1} | ${2} | ${3}
    ${{ leading: true, trailing: false, maxWait: 210 }}  | ${1} | ${1} | ${1} | ${1} | ${2}
    ${{ leading: false, trailing: true, maxWait: 210 }}  | ${0} | ${0} | ${0} | ${1} | ${2}
  `('options=$options', ({ options, _0, _190, _200, _210, _500 }) => {
    const callback = jest.fn();

    function Component() {
      // @ts-ignore
      const debounced = useDebouncedCallback(callback, 200, options);

      debounced();
      expect(callback.mock.calls.length).toBe(_0);

      setTimeout(() => {
        expect(callback.mock.calls.length).toBe(_190);
        debounced();
      }, 191);

      setTimeout(() => {
        expect(callback.mock.calls.length).toBe(_200);
        debounced();
      }, 201);

      setTimeout(() => {
        expect(callback.mock.calls.length).toBe(_210);
        debounced();
      }, 211);

      setTimeout(() => {
        expect(callback.mock.calls.length).toBe(_500);
      }, 500);

      return null;
    }
    render(<Component />);

    act(() => {
      jest.runAllTimers();
    });
  });

  it('will call callback only with the latest params', () => {
    const callback = jest.fn((param) => {
      expect(param).toBe('Right param');
    });

    function Component() {
      const debounced = useDebouncedCallback(callback, 1000);
      debounced('Wrong param');
      setTimeout(() => {
        debounced('Right param');
      }, 500);
      return null;
    }
    render(<Component />);

    act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(callback.mock.calls.length).toBe(0);

    act(() => {
      jest.advanceTimersByTime(1000);
    });

    expect(callback.mock.calls.length).toBe(1);
  });

  it('will cancel delayed callback when cancel method is called', () => {
    const callback = jest.fn();

    function Component() {
      const debounced = useDebouncedCallback(callback, 1000);
      debounced();
      setTimeout(debounced.cancel, 500);
      return null;
    }
    render(<Component />);

    act(() => {
      jest.runAllTimers();
    });

    expect(callback.mock.calls.length).toBe(0);
  });

  it('will change callback function, if params from dependencies has changed', () => {
    function Component({ text }) {
      const debounced = useDebouncedCallback(
        useCallback(
          jest.fn(() => {
            expect(text).toBe('Right param');
          }),
          [text]
        ),
        1000
      );
      return <button role="click" onClick={debounced} />;
    }
    const tree = render(<Component text="Wrong param" />);

    tree.rerender(<Component text="Right param" />);

    act(() => {
      fireEvent.click(screen.getByRole('click'));
    });

    act(() => {
      jest.runAllTimers();
    });
  });

  it("won't change callback function, if params from dependencies hasn't changed", () => {
    function Component({ text }) {
      const debounced = useDebouncedCallback(
        useCallback(
          jest.fn(() => {
            expect(text).toBe('Right param');
          }),
          []
        ),
        1000
      );
      return <button role="click" onClick={debounced} />;
    }
    const tree = render(<Component text="Right param" />);

    tree.rerender(<Component text="Wrong param" />);

    fireEvent.click(screen.getByRole('click'));

    act(() => {
      jest.runAllTimers();
    });
  });

  it('call callback with the latest value if maxWait time exceed', () => {
    const callback = (value) => expect(value).toBe('Right value');

    function Component({ text }) {
      const debounced = useDebouncedCallback(callback, 500, { maxWait: 600 });
      debounced(text);
      return <span>{text}</span>;
    }
    const tree = render(<Component text="Wrong Value" />);

    act(() => {
      jest.advanceTimersByTime(400);
      tree.rerender(<Component text="Right value" />);
    });

    act(() => {
      jest.advanceTimersByTime(400);
    });
  });

  it('will call callback if maxWait time exceed', () => {
    const callback = jest.fn();

    function Component({ text }) {
      const debounced = useDebouncedCallback(callback, 500, { maxWait: 600 });
      debounced();
      return <span role="test">{text}</span>;
    }
    const tree = render(<Component text="one" />);

    expect(callback.mock.calls.length).toBe(0);
    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('one');

    act(() => {
      jest.advanceTimersByTime(400);
      tree.rerender(<Component text="test" />);
    });

    expect(callback.mock.calls.length).toBe(0);
    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('test');

    act(() => {
      jest.advanceTimersByTime(400);
    });

    expect(callback.mock.calls.length).toBe(1);
  });

  it('will cancel callback if maxWait time exceed and cancel method was invoked', () => {
    const callback = jest.fn();

    function Component({ text }) {
      const debounced = useDebouncedCallback(callback, 500, { maxWait: 600 });
      debounced();
      if (text === 'test') {
        debounced.cancel();
      }
      return <span role="test">{text}</span>;
    }
    const tree = render(<Component text="one" />);

    expect(callback.mock.calls.length).toBe(0);
    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('one');

    act(() => {
      jest.advanceTimersByTime(400);
      // @ts-ignore
      expect(screen.getByRole('test')).toHaveTextContent('one');
    });

    expect(callback.mock.calls.length).toBe(0);
    tree.rerender(<Component text="test" />);

    act(() => {
      jest.advanceTimersByTime(400);
    });

    expect(callback.mock.calls.length).toBe(0);
  });

  it('will call pending callback if callPending function is called', () => {
    const callback = jest.fn();

    function Component({ text }) {
      const debounced = useDebouncedCallback(callback, 500);
      debounced();
      if (text === 'test') {
        debounced.flush();
      }
      return <span role="test">{text}</span>;
    }
    const tree = render(<Component text="one" />);

    expect(callback.mock.calls.length).toBe(0);
    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('one');

    act(() => {
      tree.rerender(<Component text="test" />);
    });

    expect(callback.mock.calls.length).toBe(1);
  });

  it('won\t call pending callback if callPending function is called and there are no items in queue', () => {
    const callback = jest.fn();

    function Component({ text }) {
      const debounced = useDebouncedCallback(callback, 500);
      if (text === 'test') {
        debounced.flush();
      }
      return <span role="test">{text}</span>;
    }
    const tree = render(<Component text="one" />);

    expect(callback.mock.calls.length).toBe(0);
    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('one');

    act(() => {
      tree.rerender(<Component text="test" />);
    });

    expect(callback.mock.calls.length).toBe(0);
    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('test');
  });

  it('won\t call pending callback if callPending function is called and cancel method is also executed', () => {
    const callback = jest.fn();

    function Component({ text }) {
      const debounced = useDebouncedCallback(callback, 500);
      debounced();
      if (text === 'test') {
        debounced.cancel();
        debounced.flush();
      }
      return <span role="test">{text}</span>;
    }
    const tree = render(<Component text="one" />);

    expect(callback.mock.calls.length).toBe(0);
    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('one');

    act(() => {
      tree.rerender(<Component text="test" />);
    });

    expect(callback.mock.calls.length).toBe(0);
    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('test');
  });

  it('will call pending callback if callPending function is called on component unmount', () => {
    const callback = jest.fn();

    function Component({ text }) {
      const debounced = useDebouncedCallback(callback, 500);

      debounced();
      useEffect(() => {
        return () => {
          debounced.flush();
        };
      }, []);
      return <span role="test">{text}</span>;
    }
    const tree = render(<Component text="one" />);

    expect(callback.mock.calls.length).toBe(0);
    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('one');

    act(() => {
      tree.unmount();
    });

    expect(callback.mock.calls.length).toBe(1);
  });

  it('resumes a call whose timer expired while effects were unmounted', () => {
    const callback = jest.fn();
    let debounced;
    let effectRuns = 0;

    // StrictMode unmounts every effect, then runs this child's effect again
    // before the parent's, so the timer expires while the hook is unmounted.
    function Child() {
      useEffect(() => {
        effectRuns += 1;
        if (effectRuns === 1) {
          debounced('first');
        } else {
          jest.advanceTimersByTime(500);
        }
      }, []);
      return null;
    }

    function Component() {
      debounced = useDebouncedCallback(callback, 500);
      return <Child />;
    }

    render(<Component />, { wrapper: React.StrictMode });
    expect(effectRuns).toBe(2);
    expect(callback).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(0);
    });
    expect(callback.mock.calls).toEqual([['first']]);
    expect(debounced.isPending()).toBe(false);

    debounced('second');
    act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(callback.mock.calls).toEqual([['first'], ['second']]);
  });

  it('will call callback on unmount if flushOnExit=true', () => {
    const callback = jest.fn();

    function Component({ text }) {
      const debounced = useDebouncedCallback(callback, 500, {
        flushOnExit: true,
      });

      debounced();
      return <span role="test">{text}</span>;
    }
    const tree = render(<Component text="one" />);

    expect(callback.mock.calls.length).toBe(0);
    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('one');

    act(() => {
      tree.unmount();
    });

    expect(callback.mock.calls.length).toBe(1);
  });

  it('does not flush a queued callback when flushOnExit is turned off', () => {
    const callback = jest.fn();

    function Component({ flushOnExit }: { flushOnExit: boolean }) {
      const debounced = useDebouncedCallback(callback, 500, { flushOnExit });
      return <button onClick={() => debounced()}>Queue callback</button>;
    }

    const tree = render(<Component flushOnExit />);
    fireEvent.click(screen.getByRole('button'));
    tree.rerender(<Component flushOnExit={false} />);

    expect(callback).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'uses the current flushOnExit value on visibility change and unmount (%s)',
    (flushOnExit) => {
      const callback = jest.fn();
      const { result, rerender, unmount } = renderHook(
        ({ enabled }) =>
          useDebouncedCallback(callback, 500, { flushOnExit: enabled }),
        { initialProps: { enabled: true } }
      );
      const visibility = jest
        .spyOn(document, 'visibilityState', 'get')
        .mockReturnValue('hidden');
      try {
        act(() => {
          result.current();
        });
        rerender({ enabled: false });
        act(() => {
          document.dispatchEvent(new Event('visibilitychange'));
        });
        expect(callback).not.toHaveBeenCalled();
        rerender({ enabled: flushOnExit });
        act(() => {
          document.dispatchEvent(new Event('visibilitychange'));
        });
        expect(callback).toHaveBeenCalledTimes(flushOnExit ? 1 : 0);
        if (flushOnExit) {
          act(() => {
            result.current();
          });
        }
        unmount();
        expect(callback).toHaveBeenCalledTimes(flushOnExit ? 2 : 0);
        act(() => {
          jest.runAllTimers();
        });
        expect(callback).toHaveBeenCalledTimes(flushOnExit ? 2 : 0);
      } finally {
        visibility.mockRestore();
      }
    }
  );

  it('no action when debounced never called, even after unmount with flushOnExit=true', () => {
    const callback = jest.fn();

    function Component({ text }) {
      const debounced = useDebouncedCallback(callback, 500, {
        flushOnExit: true,
      });
      return <span role="test">{text}</span>;
    }
    const tree = render(<Component text="one" />);

    expect(callback.mock.calls.length).toBe(0);
    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('one');

    act(() => {
      tree.unmount();
    });

    expect(callback.mock.calls.length).toBe(0);
  });

  it('will call on visibilitychange:hidden', () => {
    const callback = jest.fn();

    function Component({ text }) {
      const debounced = useDebouncedCallback(callback, 500, {
        trailing: true,
        flushOnExit: true,
      });
      debounced();
      return <span role="test">{text}</span>;
    }
    const tree = render(<Component text="one" />);

    expect(callback.mock.calls.length).toBe(0);
    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('one');

    const visibilityStateMock = jest
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(callback.mock.calls.length).toBe(1);
    visibilityStateMock.mockRestore();
  });

  it('will memoize debouncedCallback', () => {
    let debouncedCallbackCached: any = null;

    function Component({ text }) {
      const debounced = useDebouncedCallback(
        useCallback(() => {}, []),
        500
      );

      if (debouncedCallbackCached) {
        expect(debounced).toBe(debouncedCallbackCached);
      }
      debouncedCallbackCached = debounced;

      return <span role="test">{text}</span>;
    }
    const tree = render(<Component text="one" />);

    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('one');

    act(() => {
      tree.rerender(<Component text="two" />);
    });
  });

  it('will change reference to debouncedCallback timeout is changed', () => {
    expect.assertions(3);
    let debouncedCallbackCached: any = null;
    let timeoutCached = null;

    function Component({ text, timeout }) {
      const debounced = useDebouncedCallback(
        useCallback(() => {}, [text]),
        timeout
      );

      if (debouncedCallbackCached) {
        if (timeoutCached === timeout) {
          expect(debounced).toBe(debouncedCallbackCached);
        } else {
          expect(debounced).not.toBe(debouncedCallbackCached);
        }
      }
      debouncedCallbackCached = debounced;
      timeoutCached = timeout;

      return <span role="test">{text}</span>;
    }
    const tree = render(<Component timeout={500} text="one" />);

    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('one');

    act(() => {
      tree.rerender(<Component text="one" timeout={500} />);
    });

    act(() => {
      tree.rerender(<Component text="1000" timeout={1000} />);
    });
  });

  it('will call the latest callback', () => {
    expect.assertions(1);

    function Component({ callback }) {
      const debounced = useDebouncedCallback(callback, 500);
      const counter = useRef(1);

      useEffect(() => {
        // this useEffect should be called only once
        debounced(counter.current);

        counter.current = counter.current + 1;
      }, [debounced]);

      return null;
    }
    const tree = render(
      <Component
        callback={() => {
          throw new Error("This callback shouldn't be executed");
        }}
      />
    );

    act(() => {
      tree.rerender(
        <Component
          callback={(counter) => {
            // This callback should be called with counter === 1
            expect(counter).toBe(1);
          }}
        />
      );
    });

    jest.advanceTimersByTime(500);
  });

  it('will change reference to debouncedCallback if maxWait or delay option is changed', () => {
    expect.assertions(5);
    let debouncedCallbackCached: any = null;
    let cachedObj: any = null;

    function Component({ text, maxWait = 1000, delay = 500 }) {
      const debounced = useDebouncedCallback(
        useCallback(() => {}, []),
        delay,
        { maxWait }
      );

      if (debouncedCallbackCached) {
        if (cachedObj.delay === delay && cachedObj.maxWait === maxWait) {
          expect(debounced).toBe(debouncedCallbackCached);
        } else {
          expect(debounced).not.toBe(debouncedCallbackCached);
        }
      }
      debouncedCallbackCached = debounced;
      cachedObj = { text, maxWait, delay };

      return <span role="test">{text}</span>;
    }
    const tree = render(<Component text="one" />);

    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('one');

    act(() => {
      tree.rerender(<Component text="one" />);
    });

    act(() => {
      tree.rerender(<Component text="two" />);
    });

    act(() => {
      tree.rerender(<Component text="two" delay={1} />);
    });

    act(() => {
      tree.rerender(<Component maxWait={2} text="two" />);
    });
  });

  it('will memoize callPending', () => {
    let callPendingCached: any = null;

    function Component({ text }) {
      const debounced = useDebouncedCallback(
        useCallback(() => {}, []),
        500
      );

      if (callPendingCached) {
        expect(debounced.flush).toBe(callPendingCached);
      }
      callPendingCached = debounced.flush;

      return <span role="test">{text}</span>;
    }
    const tree = render(<Component text="one" />);

    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('one');

    act(() => {
      tree.rerender(<Component text="two" />);
    });
  });

  it('will memoize debounced object', () => {
    let cached: any = null;

    function Component({ text }) {
      const debounced = useDebouncedCallback(
        useCallback(() => {}, []),
        500
      );

      if (cached) {
        expect(debounced).toBe(cached);
      }
      cached = debounced;

      return <span role="test">{text}</span>;
    }
    const tree = render(<Component text="one" />);

    // @ts-ignore
    expect(screen.getByRole('test')).toHaveTextContent('one');

    act(() => {
      tree.rerender(<Component text="two" />);
    });
  });

  it('pending indicates whether we have pending callbacks', () => {
    function Component({ text }) {
      const debounced = useDebouncedCallback(
        useCallback(() => {}, []),
        500
      );

      expect(debounced.isPending()).toBeFalsy();
      debounced();
      expect(debounced.isPending()).toBeTruthy();
      debounced.flush();
      expect(debounced.isPending()).toBeFalsy();

      return <span>{text}</span>;
    }
    render(<Component text="one" />);
  });

  it('should use the latest callback when called during render with leading: true', () => {
    const callbackFirst = jest.fn();
    const callbackSecond = jest.fn();

    function Component({ callback }: { callback: () => void }) {
      const debounced = useDebouncedCallback(callback, 1000, {
        leading: true,
        trailing: false,
      });
      // Call debounced during render — before useEffect has a chance to run.
      // This simulates the pattern where debounced is invoked synchronously.
      debounced();
      return null;
    }

    const tree = render(<Component callback={callbackFirst} />);

    expect(callbackFirst).toHaveBeenCalledTimes(1);
    expect(callbackSecond).toHaveBeenCalledTimes(0);

    // Let the leading cooldown expire so next call triggers leading edge again
    act(() => {
      jest.runAllTimers();
    });

    // Re-render with a new callback — debounced() is called during render,
    // BEFORE useEffect fires. With the useEffect-based ref update,
    // funcRef.current still points to callbackFirst at this point.
    tree.rerender(<Component callback={callbackSecond} />);

    // The new callback should have been called, not the old one
    expect(callbackSecond).toHaveBeenCalledTimes(1);
    expect(callbackFirst).toHaveBeenCalledTimes(1);
  });
});
