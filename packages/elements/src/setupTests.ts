import '@testing-library/jest-dom';
import { registerIconLibrary } from '@shoelace-style/shoelace/dist/utilities/icon-library.js';

registerIconLibrary('default', {
  resolver: (iconName) => `#${iconName}`,
  spriteSheet: true
});
