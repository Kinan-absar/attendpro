/** True on the public "try it" page (/?demo). Everything there is sample data, and nothing leaves the browser. */
export const isDemo = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('demo');
export const demoLink = '/?demo';
