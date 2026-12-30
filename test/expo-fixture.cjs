'use strict';
const fs = require('node:fs');
const path = require('node:path');

function write(root, name, value) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
}

function expoFixture(root) {
  write(root, 'node_modules/expo-font/package.json', '{"name":"expo-font","main":"build/ExpoFontLoader.web.js"}');
  write(root, 'node_modules/expo-font/build/serverContext.web.js',
    'import { AsyncLocalStorage } from "node:async_hooks"; export const isServerFontLoaded = () => !!new AsyncLocalStorage();');
  write(root, 'node_modules/expo-font/build/ExpoFontLoader.web.js',
    'import { isServerFontLoaded } from "./serverContext"; export const fontReady = () => !isServerFontLoaded("Fixture");');
  write(root, 'node_modules/@expo/vector-icons/package.json', '{"name":"@expo/vector-icons","main":"createIconSet.js"}');
  write(root, 'node_modules/@expo/vector-icons/createIconSet.js',
    'import IconButton from "./vendor/icon-button"; export default function Icon() { return <IconButton />; }');
  write(root, 'node_modules/@expo/vector-icons/vendor/icon-button.js',
    'import { fontReady } from "expo-font"; export default function IconButton() { return <span>{!__DEV__ && process.env.EXPO_OS === "web" && fontReady() ? "Expo icon" : "Missing font"}</span>; }');
}

const expoPage = heading => 'import Icon from "@expo/vector-icons"; export default () => <main><p>' +
  heading + '</p><Icon /></main>;';

module.exports = { expoFixture, expoPage };
