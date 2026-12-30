/**
 * The light build ships no types of its own — `lottie-web`'s own declaration
 * describes the full player, which is not what is imported here.
 */
declare module 'lottie-web/build/player/esm/lottie_light.min.js' {
  interface Animation { destroy(): void }
  interface Config {
    container:     Element;
    renderer:      'svg';
    loop:          boolean;
    autoplay:      boolean;
    animationData: unknown;
  }
  const lottie: { loadAnimation(config: Config): Animation };
  export default lottie;
}
