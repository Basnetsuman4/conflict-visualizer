import React from 'react';

const origin = 'https://visualmerge.invalid';
const initial = window.__visualmergeData?.route ?? '/';
const empty = () => {};

function hrefString(href) {
  if (typeof href === 'string') return href;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(href?.query ?? {})) {
    for (const entry of Array.isArray(value) ? value : [value]) {
      if (entry != null) query.append(key, String(entry));
    }
  }
  const search = query.toString();
  return (href?.pathname ?? '/') + (search ? '?' + search : '') + (href?.hash ?? '');
}

const history = [new URL(hrefString(initial), origin)];
let position = 0;
const subscribers = new Set();
const subscribe = callback => {
  subscribers.add(callback);
  return () => subscribers.delete(callback);
};
const notify = () => subscribers.forEach(callback => callback());
const snapshot = () => history[position];

function navigate(href, replace = false) {
  const next = new URL(hrefString(href), snapshot());
  if (next.origin !== origin) return;
  if (replace) {
    history[position] = next;
  } else {
    history.splice(position + 1, history.length, next);
    position++;
  }
  notify();
}

const routerActions = {
  push: href => navigate(href), replace: href => navigate(href, true),
  back: () => { if (position > 0) { position--; notify(); } },
  forward: () => { if (position < history.length - 1) { position++; notify(); } },
  prefetch: async () => {}, refresh: empty, reload: empty
};

function useRoute() { return React.useSyncExternalStore(subscribe, snapshot); }
export function usePathname() { return useRoute().pathname; }
export function useSearchParams() { return useRoute().searchParams; }
export function useParams() { return window.__visualmergeData?.params ?? {}; }

export function useRouter() {
  const route = useRoute();
  return {
    ...routerActions, pathname: route.pathname, route: route.pathname,
    asPath: route.pathname + route.search + route.hash,
    query: { ...useParams(), ...Object.fromEntries(route.searchParams) },
    isReady: true, events: { on: empty, off: empty, emit: empty }
  };
}

export const Link = React.forwardRef(function Link({
  href, children, onClick, replace, prefetch: _prefetch, scroll: _scroll, shallow: _shallow, ...props
}, ref) {
  return React.createElement('a', {
    ...props, href: hrefString(href), ref,
    onClick: event => {
      onClick?.(event);
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigate(href, replace);
    }
  }, children);
});

export const Image = React.forwardRef(function Image({
  src, alt = '', width, height, fill, style, priority, preload: _preload,
  quality: _quality, loader: _loader, unoptimized: _unoptimized, placeholder: _placeholder,
  blurDataURL: _blurDataURL, onLoadingComplete, onLoad, ...props
}, ref) {
  const image = typeof src === 'object' && src !== null ? src : { src };
  return React.createElement('img', {
    ...props, src: image.src, alt, ref, width: fill ? undefined : width ?? image.width,
    height: fill ? undefined : height ?? image.height, loading: priority ? 'eager' : props.loading,
    style: fill ? { position: 'absolute', inset: 0, width: '100%', height: '100%', ...style } : style,
    onLoad: event => { onLoad?.(event); onLoadingComplete?.(event.currentTarget); }
  });
});

export function Head() { return null; }

export function dynamic(loader, options = {}) {
  const Component = React.lazy(async () => {
    const result = await loader();
    return { default: result?.default ?? result };
  });
  return function PreviewDynamic(props) {
    const fallback = options.loading ? React.createElement(options.loading, { isLoading: true }) : null;
    return React.createElement(React.Suspense, { fallback }, React.createElement(Component, props));
  };
}

