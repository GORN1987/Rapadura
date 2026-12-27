import { useEffect, useState } from 'react';

const read = () => ({
    height: Math.round(window.visualViewport?.height ?? window.innerHeight),
    top: Math.round(window.visualViewport?.offsetTop ?? 0)
});

/**
 * The part of the page that is really visible: { height, top } in pixels. Unlike 100vh, it shrinks
 * when a phone shows its on-screen keyboard or browser bars. Only followed while `active`.
 */
export default function useVisualViewport(active = true) {
    const [viewport, setViewport] = useState(read);

    useEffect(() => {
        if (!active) return undefined;
        const target = window.visualViewport || window;
        const update = () => setViewport((current) => {
            const next = read();
            return next.height === current.height && next.top === current.top ? current : next;
        });
        update();
        target.addEventListener('resize', update);
        target.addEventListener('scroll', update);
        return () => {
            target.removeEventListener('resize', update);
            target.removeEventListener('scroll', update);
        };
    }, [active]);

    return viewport;
}
