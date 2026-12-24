# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.1] - 2026-12-24

### Bug Fixes

- **i18n**: Avoid browser.i18n.getMessage crash in offscreen document ([f3fc027](https://github.com/tomowang/anysub/commit/f3fc0272fff8d7c0d5cc7a6a2b6f9d2b2892b39f))

## [0.3.0] - 2026-12-19

### Features

- **i18n**: Add multi-language localization and UI locale switcher ([01dc160](https://github.com/tomowang/anysub/commit/01dc16047fa956214cec3faa6ef91283bb5bb721))
- **languages**: Add all 39 Whisper and Chrome Translator languages ([c3201c9](https://github.com/tomowang/anysub/commit/c3201c9058ac856cabd027c4417db87f006cbc46))

## [0.2.0] - 2026-12-16

### Bug Fixes

- **background**: Update transcript URL even when tab title already matches ([3acebf2](https://github.com/tomowang/anysub/commit/3acebf260a78bc32acb4a7a141fc683702fb84c6))
- **background**: Prefer saved config over stale idle status on worker wake ([437188d](https://github.com/tomowang/anysub/commit/437188dc68f2441ed095733bc6deff8c1fb631fe))
- **background**: Validate capture start before replacing transcript ([4533740](https://github.com/tomowang/anysub/commit/4533740d30c518ce6971dcf9c15a2021e7b8474e))
- **capture**: Prevent start/stop overlap races across offscreen and background ([d25a63e](https://github.com/tomowang/anysub/commit/d25a63e394f7a20b6a035f5dc338fbd119b21039))
- **capture**: Sync page metadata via content script and clarify activeTab error ([4a2c831](https://github.com/tomowang/anysub/commit/4a2c83158f30d747b9c139e8d485e7418fd185ba))
- **sidepanel**: Avoid duplicate scrollToEntry on search navigation ([aec0855](https://github.com/tomowang/anysub/commit/aec085545e552f2a092cc035dddcfabd956e6197))
- **pipeline**: Serialize offscreen creation and surface fatal errors ([6a95b25](https://github.com/tomowang/anysub/commit/6a95b257e5fe763061f076b99b8e5662db6072b1))
- **popup**: Move overlay settings sendMessage out of setState updater ([97c4078](https://github.com/tomowang/anysub/commit/97c4078928ea04a0d3505c9d85bc491e844cc940))
- **ui**: Abort in-flight translator pre-warm when stopping capture ([6d5c09a](https://github.com/tomowang/anysub/commit/6d5c09ae5b992b304661504667a5ec9b717dc07a))
- **content**: Clean up listeners on invalidation and defer initial sync ([5ecefad](https://github.com/tomowang/anysub/commit/5ecefad2ddea37a34f2916f11aef5d35f4ecf813))
- **popup**: Replace placeholder default popup title ([c55c805](https://github.com/tomowang/anysub/commit/c55c8051f2208377bc9030986d89dc0c63b39838))
- **offscreen**: Guard stale capture sessions and dispose whisper pipelines ([9564b1b](https://github.com/tomowang/anysub/commit/9564b1b44dc96516b740ffc27b7f75a8ba70a6ff))
- **vad**: Defer state tensor disposal during in-flight inference ([86156f9](https://github.com/tomowang/anysub/commit/86156f908d2914a2249b6c022b9398719ced5e24))
- **background**: Persist capture status across service worker restarts ([fa1a014](https://github.com/tomowang/anysub/commit/fa1a0147eda2bc21d2f505f67c67f069d2c948be))

### Performance

- **audio**: Add butterworth low-pass anti-aliasing filter before downsampling ([a0c4430](https://github.com/tomowang/anysub/commit/a0c4430379660966c0c8c7eedb6d9ceb957d4d8b))

### Documentation

- **store**: Clarify first-run model downloads and local session storage ([11843fd](https://github.com/tomowang/anysub/commit/11843fd5dd93d6fb1ca7b3cfdb6b9879590295ee))
- **store**: Rewrite listing and manifest description for end users ([47beda6](https://github.com/tomowang/anysub/commit/47beda67e07c4dc5da80ef761b42ce58494c4ae2))

### Build

- **ort**: Deduplicate onnxruntime-web and unused wasm assets ([a20a90f](https://github.com/tomowang/anysub/commit/a20a90ff3386955c89880667ff62a265ef0fcb54))

### Miscellaneous Tasks

- Clean up vad overlap, clipboard fallback, scripts, and docs ([a61d966](https://github.com/tomowang/anysub/commit/a61d966542cdfccdfcef5eda87aac83a4fc23b4a))

## [0.1.1] - 2026-12-12

### Bug Fixes

- **manifest**: Remove unused scripting permission ([b59ca94](https://github.com/tomowang/anysub/commit/b59ca94526ab3c8dbca1ac58ed0971a9d72ad413))

### Documentation

- **store**: Add chrome web store listing and assets ([452c164](https://github.com/tomowang/anysub/commit/452c16439e6865160b8dba325804a45689394c10))

## [0.1.0] - 2026-12-11

### Features

- **sidepanel**: Add searchable full-height transcript side panel ([f434038](https://github.com/tomowang/anysub/commit/f4340382386a003cee00050ddecc4810e9cf0c0a))
- **shortcut**: Toggle live capture with keyboard shortcut and persist capture config ([a25107d](https://github.com/tomowang/anysub/commit/a25107dd12ffe7a33487938117655d459466ef4b))
- **lang**: Support simplified and traditional chinese with opencc conversion ([153470f](https://github.com/tomowang/anysub/commit/153470fffdb18746fe9d42966df30290fd62fca6))
- **whisper**: Add .en models, precision presets, backend badge, and fix capture timeout ([f465934](https://github.com/tomowang/anysub/commit/f465934aab8bb61f7a932e93aa5928da60fa3f0d))
- **shortcuts**: Add Alt+S command to toggle subtitle overlay ([a3e415b](https://github.com/tomowang/anysub/commit/a3e415b99b66bc9788ccfa39bfacb6b7b3334340))
- **overlay**: Add display modes, appearance settings, resizing, and title-bar actions ([38d738a](https://github.com/tomowang/anysub/commit/38d738ab1d43d0777d9693bcfc0c383b65b75e4f))
- **overlay**: Support fullscreen videos via Top Layer popover ([09248fc](https://github.com/tomowang/anysub/commit/09248fcf0ff1538d0bda952b706d7064d7382d1c))
- **overlay**: Show subtitle bar on audio detection with live title-bar waveform ([1e92463](https://github.com/tomowang/anysub/commit/1e92463b524192693c61ab9df0977ad2ca4c033f))
- **content**: Make subtitle overlay translucent, scrollable, copyable, and draggable ([cb0120c](https://github.com/tomowang/anysub/commit/cb0120c9ad7149ff0227a04376278fb23956c683))
- **popup**: Default audio language to EN and add Settings tab ([fd539f8](https://github.com/tomowang/anysub/commit/fd539f8c738a9fbc4a281148baa24adc3644db91))
- **assets**: Add custom AnySub extension icons and remove starter icons ([635322b](https://github.com/tomowang/anysub/commit/635322bc56f68f718f4617daa9f4910a0a50fc34))
- **vad**: Add Silero VAD v5 sentence-boundary chunking ([428a785](https://github.com/tomowang/anysub/commit/428a785bb5d1688aca7f56d3cb46d14503627aea))
- Implement local Whisper ASR and Chrome Translator MVP ([b090fa0](https://github.com/tomowang/anysub/commit/b090fa0d9f19ac6336df9276ea93e69b50de1f3e))

### Bug Fixes

- **overlay**: Keep subtitle container on top of all page elements ([c673f99](https://github.com/tomowang/anysub/commit/c673f99127bc87a5858f4994e851b448b461be37))
- **ui**: Keep popup height fixed and hide progress on main page ([734b515](https://github.com/tomowang/anysub/commit/734b515349ef44d893aeb5b2126d37916766bd0f))

### Documentation

- Write project README ([8c86a54](https://github.com/tomowang/anysub/commit/8c86a5433093669663dcd8b6c007854596314a33))
- Add AGENTS.md ([7b2e34c](https://github.com/tomowang/anysub/commit/7b2e34cf41fe24a463870dd2e459f3615c002f37))

### Styling

- **overlay**: Center header waveform and refine title-bar controls ([20a74be](https://github.com/tomowang/anysub/commit/20a74be2d86f8e7073a46f06c759cf90e802ed1b))

### Miscellaneous Tasks

- **deps**: Disable unused onnxruntime-node and protobufjs build scripts ([f53a587](https://github.com/tomowang/anysub/commit/f53a5875e2631bc3ab5cadb7a77322859da076d3))
- Bootstrap project ([2d0fc93](https://github.com/tomowang/anysub/commit/2d0fc93c7ef9fc64c45ce6160221d9813cd5003b))
- Add MIT license ([bc52f0c](https://github.com/tomowang/anysub/commit/bc52f0c265183261b4dc8707197c5095254554fa))
- Init ([ac3a6c8](https://github.com/tomowang/anysub/commit/ac3a6c84367d5c20ebd927d1759ddb3e67497f97))

