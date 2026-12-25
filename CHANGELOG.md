## [0.11.1](https://github.com/lockgraph/lockgraph/compare/v0.11.0...v0.11.1) (2026-12-25)

### Fixes & improvements
* fix(pnpm): keep the recorded lock state through modify ([6ced5f9](https://github.com/lockgraph/lockgraph/commit/6ced5f9b27136b65ee716f7df1f27cbce2f4681e))

## [0.11.0](https://github.com/lockgraph/lockgraph/compare/v0.10.2...v0.11.0) (2026-12-25)

### Features
* feat: add support for pnpm lockfiles 13, read malformed lockfiles in linear time (#52) ([0832302](https://github.com/lockgraph/lockgraph/commit/0832302c2103035d8580db02cd0cc8d9a70c4f46))

## [0.10.2](https://github.com/lockgraph/lockgraph/compare/v0.10.1...v0.10.2) (2026-12-13)

### Fixes & improvements
* fix(npm-1): resolve requires from the entry's own nested dependencies first, as npm does ([44684ae](https://github.com/lockgraph/lockgraph/commit/44684ae2728cddafbafaad2874a7f637e0c6c662))
* fix(npm-1): write each copy's requires and from as the input had them ([a615835](https://github.com/lockgraph/lockgraph/commit/a6158356de3668e28f916422168b8a4a947fbdda))
* fix(npm-1): write each copy's bundled, dev, optional and resolved as the input had them ([71fc6e5](https://github.com/lockgraph/lockgraph/commit/71fc6e52b6fa43fb7c6918278396f8f482257c71))
* fix(npm-1): write bundled copies without an invented integrity or resolved and name a dropped git integrity ([84d5d2c](https://github.com/lockgraph/lockgraph/commit/84d5d2ccbeb06a7931230c7c2fa54301aef33dcc))
* fix(formats): keep an unparseable integrity verbatim in npm, pnpm, bun and yarn-classic locks ([168cceb](https://github.com/lockgraph/lockgraph/commit/168cceb06799a0c79fb84dde16153b0f18cfff5f))

## [0.10.1](https://github.com/lockgraph/lockgraph/compare/v0.10.0...v0.10.1) (2026-12-12)

### Fixes & improvements
* fix(api): refuse malformed arguments and unreadable locks with documented errors ([9b56ceb](https://github.com/lockgraph/lockgraph/commit/9b56ceb1241ab81af5f5acb3ec9833023e75c32f))

## [0.10.0](https://github.com/lockgraph/lockgraph/compare/v0.9.3...v0.10.0) (2026-12-10)

### Fixes & improvements
* docs(api): ship a doc comment on every public entry point ([3003d60](https://github.com/lockgraph/lockgraph/commit/3003d60cd6d26efdfadc10045800092319340dbe))
* refactor(source): split the pnpm and yarn-classic source scanners into named steps ([f7c14fc](https://github.com/lockgraph/lockgraph/commit/f7c14fc77c25f30b9d4a65f8900b258565067734))
* fix(formats): keep one dependency per name in every name-keyed target and name each dropped edge ([913fbd8](https://github.com/lockgraph/lockgraph/commit/913fbd82234b44d4fa86b30bd88c26b299505e17))
* fix(yarn-berry): refuse a lock that is not SYML as PARSE_FAILED ([97260f0](https://github.com/lockgraph/lockgraph/commit/97260f020721b17413ef6acaa9646ddaa7ad56c5))
* fix(yarn-berry): keep one entry per dependency name instead of refusing the conversion ([fd7cff1](https://github.com/lockgraph/lockgraph/commit/fd7cff18aa377828b00c987a043187c8ad929744))
* fix(api): put a strict refusal's diagnostics on the thrown error ([4133a2a](https://github.com/lockgraph/lockgraph/commit/4133a2a062ba372587045a254229e81660e9c739))
* fix(yarn-classic): keep an unparseable integrity and its resolved line verbatim ([e4cd6f0](https://github.com/lockgraph/lockgraph/commit/e4cd6f047c292bb4fa7610d3404bf86000bb986a))
* fix(pnpm): read YAML block scalars and spell scalars as pnpm's dumper does ([16bf0a9](https://github.com/lockgraph/lockgraph/commit/16bf0a97c91a3b8dbad90cbbe6ff85ec98f31ba6))
* fix(yarn-berry): write linkType hard for a file: directory ([804d354](https://github.com/lockgraph/lockgraph/commit/804d3541c4f5b0745d45f6f21c94adab9f22c38d))
* fix(yarn-berry): quote a negated condition as yarn writes it ([528ba65](https://github.com/lockgraph/lockgraph/commit/528ba65be37e6634d44b8a5d3ad69721bb2730ae))

### Features
* feat(registry): refuse a failed registry request as REGISTRY_UNAVAILABLE ([2a6f8ac](https://github.com/lockgraph/lockgraph/commit/2a6f8accd82e0a3bc2d4f591b1efa81a1f149c5a))

## [0.9.3](https://github.com/lockgraph/lockgraph/compare/v0.9.2...v0.9.3) (2026-12-07)

### Fixes & improvements
* fix(yarn-berry): keep cacheKey and bare checksums through the lockgraph format ([metadata.cacheKey under --immutable: 4.13.0 and 3.8.7 both
refuse their own lock without it (YN0028). The lockgraph format holds no Berry
sidecar, so berry -> lockgraph -> berry dropped cacheKey from 294 of 315 corpus
locks and re-spelled yarn 4.0's bare v8 checksums as `10c0/<hex>`. A bare
checksum now carries its generation as berryChecksumBareCacheKey (a lockgraph F
slot), and a graph with no Berry state emits the cacheKey its checksums agree on.
Every vendored yarn (2.4.3, v5-v10) accepts the replay byte-identically.](https://github.com/lockgraph/lockgraph/commit/0856249))
* fix(yarn-classic): ignore a workspace member's resolutions ([728f0ef](https://github.com/lockgraph/lockgraph/commit/728f0ef7d6f9f59c906a297733e29e5041ca766c))
* fix(yarn-classic): bind a declaration to the workspace member its range admits ([f1a93da](https://github.com/lockgraph/lockgraph/commit/f1a93da39d4a7fa41964b966d49c46e626bc23e1))
* fix(yarn-classic): keep the entries the root's resolutions request ([ed8eaa1](https://github.com/lockgraph/lockgraph/commit/ed8eaa158e3d1db6b62a1ef7727a4547413681a1))
* fix(stringify): name each unreachable node a strict emit refuses ([e316a00](https://github.com/lockgraph/lockgraph/commit/e316a0034cf7128a465b5bffdee71828a187b9ed))
* fix(yarn-classic): anchor a root that shares a member's name@version without its name ([de954d9](https://github.com/lockgraph/lockgraph/commit/de954d9bff9dc1377b7c646f44f00264cc761da6))
* fix(yarn-classic): quote dependency names that yarn 1 would read as numbers or booleans ([afa4e47](https://github.com/lockgraph/lockgraph/commit/afa4e4700ebe09d36072a8dd9b77f7d51a84cfbb))

## [0.9.2](https://github.com/lockgraph/lockgraph/compare/v0.9.1...v0.9.2) (2026-12-07)

### Fixes & improvements
* fix(yarn-classic): keep every entry when cwd discovers only the root manifest ([14da226](https://github.com/lockgraph/lockgraph/commit/14da226d4748e908f4353d09d7653475c6d9297a))

## [0.9.1](https://github.com/lockgraph/lockgraph/compare/v0.9.0...v0.9.1) (2026-12-06)

### Fixes & improvements
* fix: fix berry override range (#48) ([1ac5780](https://github.com/lockgraph/lockgraph/commit/1ac578014843f9501ba38ae6630e7536765a2791))

## [0.9.0](https://github.com/lockgraph/lockgraph/compare/v0.8.1...v0.9.0) (2026-09-29)

### Features
* feat: anchor yarn-classic root descriptors from manifests and add replaceRange ([2864e5d](https://github.com/lockgraph/lockgraph/commit/2864e5de5b080be77e6844b634ee18577deba7a9))

## [0.8.1](https://github.com/lockgraph/lockgraph/compare/v0.8.0...v0.8.1) (2026-09-28)

### Fixes & improvements
* fix: fix packument bin (#36) ([caa270e](https://github.com/lockgraph/lockgraph/commit/caa270e0fe2b0ce196a988908ac01ac1513a0b88))

## [0.8.0](https://github.com/lockgraph/lockgraph/compare/v0.7.1...v0.8.0) (2026-09-16)

### Features
* feat: handle undefined registry (#34) ([d7247a8](https://github.com/lockgraph/lockgraph/commit/d7247a89d56a210eb5997627d01ae10a29555823))

## [0.7.1](https://github.com/lockgraph/lockgraph/compare/v0.7.0...v0.7.1) (2026-09-03)

### Fixes & improvements
* fix: fix yarn berry peers payload capture (#29) ([9effb17](https://github.com/lockgraph/lockgraph/commit/9effb172cf12472d647bbaa5f1b2c5f01891c35e))

## [0.7.0](https://github.com/lockgraph/lockgraph/compare/v0.6.7...v0.7.0) (2026-09-03)

### Features
* feat: provide support for bun lockfile v2 (#28) ([34e3250](https://github.com/lockgraph/lockgraph/commit/34e3250f9cfa540a4a493ae713fa5f374802f08d))

## [0.6.7](https://github.com/lockgraph/lockgraph/compare/v0.6.6...v0.6.7) (2026-08-31)

### Fixes & improvements
* fix(registry): narrow the mint guard and name what a strict emit lost ([907b033](https://github.com/lockgraph/lockgraph/commit/907b033fbe3dbf8be7e8479ff010156b9a16fab1))
* fix(registry): refuse a slot-tagged sha1 at the adapter boundary ([3376e89](https://github.com/lockgraph/lockgraph/commit/3376e89daf7c86e54801994954365a3b2fb50cc1))

## [0.6.6](https://github.com/lockgraph/lockgraph/compare/v0.6.5...v0.6.6) (2026-08-29)

### Fixes & improvements
* refactor(api): a canonical snapshot is four projected sections ([482d4bf](https://github.com/lockgraph/lockgraph/commit/482d4bf4dc4cd68d3a94fbbd176aaf1c7a47a16e))
* refactor(registry): bind endpoint, credential and transport into one route ([8508d1a](https://github.com/lockgraph/lockgraph/commit/8508d1ab935130a8cb88b053d2711e56758a25fb))
* refactor: name the concepts behind the worst-measured functions ([85ec4a8](https://github.com/lockgraph/lockgraph/commit/85ec4a8d29795d34624f52ecf05e3e624d0d7517))
* docs: PM.md imprs ([04037ba](https://github.com/lockgraph/lockgraph/commit/04037ba2ad66b21f94d77b894031f34e55895e12))
* fix(pnpm): carry requiresBuild and certify installed trees against real installers ([af793c3](https://github.com/lockgraph/lockgraph/commit/af793c3559f688b446f7344503a5b10af0deeba5))
* fix(npm): replay bare workspace entries through the exact-path carrier ([50022fb](https://github.com/lockgraph/lockgraph/commit/50022fb7fc6f3c55f01b01c8f66f6698ffa5bd8c))

## [0.6.5](https://github.com/lockgraph/lockgraph/compare/v0.6.4...v0.6.5) (2026-08-07)

### Fixes & improvements
* fix(npm): stop flattening a legacy array engines into an object ([d213eb2](https://github.com/lockgraph/lockgraph/commit/d213eb2a2bd768463779d1154eb394559b6a5388))
* fix(npm): retain entries carrying keys the projection cannot emit ([8503090](https://github.com/lockgraph/lockgraph/commit/8503090ea04fc8644c8e86f719c28bf3526105e8))
* fix(pnpm): preserve snapshot optional bits and numeric scalar types ([76a8b75](https://github.com/lockgraph/lockgraph/commit/76a8b75105d4d980f659df12ae9d14d7b8de54f9))
* fix(npm): preserve per-path entry metadata and restore vanished install paths ([9049064](https://github.com/lockgraph/lockgraph/commit/9049064ebda0073236a508586bf1fa152849e173))
* docs: state producer behaviour, not lockgraph scores ([fa0d1fc](https://github.com/lockgraph/lockgraph/commit/fa0d1fc6145583dbaafe40af575ff37200044f23))
* fix(npm): key installed-entry flags by path, carry bundled dependencie ([da2571d](https://github.com/lockgraph/lockgraph/commit/da2571df6ab8246fbd25b2c0a134260cc93419d3))
* fix(yarn): preserve source-authored npm: protocol spelling in berry locks ([a301670](https://github.com/lockgraph/lockgraph/commit/a301670f58230def16cc20eaeb72422fc2083c3e))

## [0.6.4](https://github.com/lockgraph/lockgraph/compare/v0.6.3...v0.6.4) (2026-08-02)

### Fixes & improvements
* fix(npm): carry native root metadata and accept dependency-free locks ([a911315](https://github.com/lockgraph/lockgraph/commit/a91131570d86eb3b1b51ee9b94c3bc4d8ec91dee))
* fix(npm-1): bind source-authored mirror targets ([4594005](https://github.com/lockgraph/lockgraph/commit/459400550f66e379ccbcf2a7256807fec91de151))
* fix(pnpm): recover verified hashed workspace peers ([1818198](https://github.com/lockgraph/lockgraph/commit/1818198b843a2ca992482ca917622c1560c560f4))
* docs: make the format specs stand on their own ([f8f5505](https://github.com/lockgraph/lockgraph/commit/f8f5505060a475e2b5fab23950dd2848c0093be7))
* fix: model a hashed pnpm peer set as context, not as version ([2fcd5f6](https://github.com/lockgraph/lockgraph/commit/2fcd5f64e73d9176549b66d60446dc6add973dbe))
* fix: build the pnpm v5 peer tail the way pnpm builds it ([382b092](https://github.com/lockgraph/lockgraph/commit/382b09257fcc8ff0a7109649438ab67a109eb11a))
* fix: encode pnpm workspace locators the way pnpm encodes them ([f68edaf](https://github.com/lockgraph/lockgraph/commit/f68edaf4b65c9ab69fc2659dd6a514b026b9b85a))
* fix: read a lock the way its producer reads it ([3ecadfb](https://github.com/lockgraph/lockgraph/commit/3ecadfb577d62729077c6b6026e56e2d34b299d3))

## [0.6.3](https://github.com/lockgraph/lockgraph/compare/v0.6.2...v0.6.3) (2026-08-01)

### Fixes & improvements
* fix: emit pnpm locks that pnpm can install ([691ec26](https://github.com/lockgraph/lockgraph/commit/691ec26f7fbcd83a160ee3b40b66264c0768334f))
* fix: read the lockfile shapes producers actually write ([ca9757f](https://github.com/lockgraph/lockgraph/commit/ca9757f980c2f8f14cda5bf43a07a4963ba0eae2))
* fix: make real-world lockfiles round-trip across five formats ([e2329ea](https://github.com/lockgraph/lockgraph/commit/e2329ea7a1c1b532e32862ae6226dd9292cb3b27))
* fix: make real-world lockfiles round-trip across five formats ([3081102](https://github.com/lockgraph/lockgraph/commit/3081102b3553cddd05e6cce4508c37ed7ddda2b3))
* fix(deno): match Deno's own bytes for modified lock ([8956d7d](https://github.com/lockgraph/lockgraph/commit/8956d7dad9fed08cb741cad6d8e49586ac276025))

## [0.6.2](https://github.com/lockgraph/lockgraph/compare/v0.6.1...v0.6.2) (2026-08-01)

### Fixes & improvements
* fix(api): preserve strict Yarn projection and declaration contracts ([2296426](https://github.com/lockgraph/lockgraph/commit/229642649ee085fd2b23df0e88feaadb28a217f1))
* fix(api): re-expose refurbish for same-format repair ([7ffcd1a](https://github.com/lockgraph/lockgraph/commit/7ffcd1a177c8b9816a4e2b8a801e5c022d32dd6d))
* docs: split convert.md and pairs.md ([cd65d8d](https://github.com/lockgraph/lockgraph/commit/cd65d8d56bb92e88d507b5a10b1fb48b0869e81d))

## [0.6.1](https://github.com/lockgraph/lockgraph/compare/v0.6.0...v0.6.1) (2026-07-31)

### Fixes & improvements
* docs: split readme.md and api.md ([b3da8f3](https://github.com/lockgraph/lockgraph/commit/b3da8f3b43fbc91816bb64dd9b9394f2b1ad7740))

## [0.6.0](https://github.com/lockgraph/lockgraph/compare/v0.5.0...v0.6.0) (2026-07-31)

### Features
* feat(api): unify operations on one options spine and one public entry ([3de5a47](https://github.com/lockgraph/lockgraph/commit/3de5a47cb0573961a7886e2d0f5c0d5364e27b2a))
* feat(api): promote downstream seams to the root facade ([698d81b](https://github.com/lockgraph/lockgraph/commit/698d81b65d503eb1acb1e55525e5f57bc95bc3a1))
* feat(enrich): persist verified artifact bytes in a private CAS ([bd6b2a0](https://github.com/lockgraph/lockgraph/commit/bd6b2a06f14c20202b2625b702e717cd2cfb4171))
* feat(enrich): fetch and verify artifact bytes from registries ([f012ff7](https://github.com/lockgraph/lockgraph/commit/f012ff75548517830204f6ef5388a508737f62f8))
* feat(enrich): accept ordered artifact source lists ([7feafbe](https://github.com/lockgraph/lockgraph/commit/7feafbe5cbdd82d7cb9300efeebe23c737e7dcc8))
* feat(api): unify target and enrich option shapes ([0adcd8a](https://github.com/lockgraph/lockgraph/commit/0adcd8aa18928079457a8802ec07ea8fbb15927f))
* feat(registry): separate npm-tarball and yarn-checksum byte sources ([a5685c1](https://github.com/lockgraph/lockgraph/commit/a5685c166d254ee881c461569a4ad2d4bb418f32))

### Fixes & improvements
* fix(baseline): attribute the subpaths package.json actually exports ([2b8a6c8](https://github.com/lockgraph/lockgraph/commit/2b8a6c8ab99df0d305f24903a522c619d28f9914))
* fix(convert): forward workspace root and artifact resource policy to enrichment ([d60bf43](https://github.com/lockgraph/lockgraph/commit/d60bf435691420f8be424b3fb321fe2b60ebfb06))
* fix: preserve npm alias identity across projections ([86b8432](https://github.com/lockgraph/lockgraph/commit/86b84322d6bd82c4e048858681131c2b4ee032f2))
* docs(yarn): describe how repacked zips are stored ([6713f62](https://github.com/lockgraph/lockgraph/commit/6713f62dbf79976cf3e62919cd80f1a7d5d4a524))
* fix: preserve npm local directory resolutions ([9ca05ad](https://github.com/lockgraph/lockgraph/commit/9ca05ad787c77ec0d43af51b61755db3177fcb86))
* fix: separate project roots from graph roots ([8beff8c](https://github.com/lockgraph/lockgraph/commit/8beff8c022da0af200e112db416fd27d1ac078e4))
* refactor(api): accept the subject first in parse, stringify and check ([84904ae](https://github.com/lockgraph/lockgraph/commit/84904aeddcde23a60f8479c975a286994141f8bd))
* docs: record measured conversion boundaries ([99074ef](https://github.com/lockgraph/lockgraph/commit/99074ef8a4f1b93ddeeedfb83df48d72e42a3683))
* fix: preserve dependency declaration semantics in projections ([0bbd36c](https://github.com/lockgraph/lockgraph/commit/0bbd36c6c81ea01c35ea4c9e76af512bd27f2c54))
* fix(npm): suppress repeated install occurrences of aliased edges ([9b64bd5](https://github.com/lockgraph/lockgraph/commit/9b64bd59e1999e7a0d677551df75537f4185b760))
* docs: readme imprs ([f9e24b4](https://github.com/lockgraph/lockgraph/commit/f9e24b42001fce47c84aeb1229424bec6c393af0))

## [0.5.0](https://github.com/lockgraph/lockgraph/compare/v0.4.0...v0.5.0) (2026-07-28)

### Features
* feat(deno): split deno.lock into deno-v2..deno-v5 format identities ([663e15b](https://github.com/lockgraph/lockgraph/commit/663e15b943702e73c9dabeaffaa51c316a0ba88e))
* feat(deno): convert deno.lock to the npm family with required manifest evidence ([deb64c6](https://github.com/lockgraph/lockgraph/commit/deb64c63f1e8e44139132c50d054887808dc4c09))
* feat(deno): add deno.lock adapter with native producer certification ([61c09c2](https://github.com/lockgraph/lockgraph/commit/61c09c2a922514c9c238a75694132a4f115f80f6))

### Fixes & improvements
* fix(formats): preserve producer-accepted unknown top-level extensions ([93f52dd](https://github.com/lockgraph/lockgraph/commit/93f52dd41852d737917241603191effe4c34580f))
* docs(deno): detail what changes between lockfile versions ([c1a67bf](https://github.com/lockgraph/lockgraph/commit/c1a67bff7912929d097d5eb59a976a64f2b300bf))
* docs: move spec to docs/spec, split arch and meta ([a6092f1](https://github.com/lockgraph/lockgraph/commit/a6092f12d356178bae0651c2e3725fefd1088fe2))
* docs: split registries into REGISTRIES.md, add default-registry column to PM.md ([8f69721](https://github.com/lockgraph/lockgraph/commit/8f69721e46e94e55c6466c6b00dd0a46e507633a))
* docs: add PM.md — the JavaScript package manager reference ([7eebc76](https://github.com/lockgraph/lockgraph/commit/7eebc76ce62d890e47b447ca74322b21150ce330))

## [0.4.0](https://github.com/lockgraph/lockgraph/compare/v0.3.0...v0.4.0) (2026-07-27)

### Features
* feat(interop): close the npm-4 conversion pair matrix and record its losses ([50dc717](https://github.com/lockgraph/lockgraph/commit/50dc717b926198960ae7a2d806d4dcb45ec1e3b0))

### Fixes & improvements
* fix: preserve pnpm workspace-peer names, patch markers and bun tuple structure on round-trip ([1426550](https://github.com/lockgraph/lockgraph/commit/1426550a9429a9928e09a7dadf85b07321f90e6a))
* fix: drop false version constants and make graph digests independent of tool identity ([6a385ee](https://github.com/lockgraph/lockgraph/commit/6a385ee6e6ca88795b9277739eefc7cf0ca31154))

## [0.3.0](https://github.com/lockgraph/lockgraph/compare/v0.2.0...v0.3.0) (2026-07-26)

### Features
* feat: provide support for npm lockfiles v4 (#20) ([d48f280](https://github.com/lockgraph/lockgraph/commit/d48f2802f469017fb296ac5a026c73686d7ac761))

## [0.2.0](https://github.com/lockgraph/lockgraph/compare/v0.1.3...v0.2.0) (2026-07-20)

### Fixes & improvements
* refactor: decompose completion engine, assessment and bun parse into phases ([565e356](https://github.com/lockgraph/lockgraph/commit/565e356db8cc2b1a6969818d27720c21f916cfc1))
* refactor: reorder companion zones, converge banner widths, sync paired diagnostic wording ([6791de5](https://github.com/lockgraph/lockgraph/commit/6791de56751c0aa2c13e338b1dfc74a4712eda93))
* refactor(formats): decompose oversized parse and build functions into phases ([f083dfd](https://github.com/lockgraph/lockgraph/commit/f083dfd299ef6d23c61f5eff435477d78d8a6fad))
* refactor(formats): reorder adapter anatomy into canonical zones ([3c43efc](https://github.com/lockgraph/lockgraph/commit/3c43efcc5d63172e579efe63c5ee5d9c4cf65b7a))
* refactor(formats): reorder core anatomy into canonical zones ([a89c0e8](https://github.com/lockgraph/lockgraph/commit/a89c0e8fc64f76cf39608a062b5629687b32bcf1))
* refactor(enrich): narrow private manifest transit ([21dd2d8](https://github.com/lockgraph/lockgraph/commit/21dd2d867c16a8c10fbf11f7a6fd6f5afdfaae39))
* refactor(enrich): route source enrichment through an exhaustive registry ([fe439d6](https://github.com/lockgraph/lockgraph/commit/fe439d64f0fb2eadb8b09883feffacf262655c49))
* refactor(api): route adapter state through an exhaustive format registry ([f4fc513](https://github.com/lockgraph/lockgraph/commit/f4fc513ce29ad2889be1b07ca7e4644667b9b8b6))
* refactor(graph): introduce internal GraphResult and DependencyManifest ([25354fc](https://github.com/lockgraph/lockgraph/commit/25354fc881fafec867f657fbe116a9e1c7eeeb7e))

### Features
* feat(graph): export GraphResult and DependencyManifest, unify result and manifest contracts ([ae1e1f6](https://github.com/lockgraph/lockgraph/commit/ae1e1f688e26ee48773fa7a5abf348e553d7355e))

## [0.1.3](https://github.com/lockgraph/lockgraph/compare/v0.1.2...v0.1.3) (2026-07-18)

### Fixes & improvements
* refactor(formats): decompose residual enrich/tree-build bodies into named phases ([a926ef0](https://github.com/lockgraph/lockgraph/commit/a926ef04eb4f54581cda3263819caf75e038fc57))
* refactor(graph): decompose mutate/topoSort/validate/walk/diff into named phases ([1668c7e](https://github.com/lockgraph/lockgraph/commit/1668c7e840abb89dad697b85c037f5763b140ebe))
* refactor(formats): decompose _yarn-berry-core and lockgraph into named phases ([a96b5c5](https://github.com/lockgraph/lockgraph/commit/a96b5c59802856f4802f38a180b376704801345c))
* fix: correct berry conditional-checksum to conditions ∩ optionalBuilds − resolutionDependencies (drop false 4.4.0 split) ([c90f955](https://github.com/lockgraph/lockgraph/commit/c90f9558425d666b228e4911dcb25d2881cf66d3))

## [0.1.2](https://github.com/lockgraph/lockgraph/compare/v0.1.1...v0.1.2) (2026-07-18)

### Fixes & improvements
* docs(spec): record the version-split conditional-checksum policy in per-version berry specs ([a5ce382](https://github.com/lockgraph/lockgraph/commit/a5ce3823ee982634a773ea25c3cb86df782dde70))
* fix: branch berry conditional-checksum policy on target yarn version (optionalBuilds gate at 4.4.0) ([5db601b](https://github.com/lockgraph/lockgraph/commit/5db601b9b82f8c4714917bf03bd192d024553ff0))
* refactor(formats): decompose parse/stringify/enrich into named phases ([80877d2](https://github.com/lockgraph/lockgraph/commit/80877d2aeeaceb4c660a625af10b61a309f16b41))
* docs(spec): record structural berry checksum gaps ([52ad553](https://github.com/lockgraph/lockgraph/commit/52ad553fa5bf2091d437cf808b9b95e2967c2467))
* fix: skip structural berry checksum gaps for conditional and alias-only entries ([4a74b45](https://github.com/lockgraph/lockgraph/commit/4a74b45032b702de6974a83e8566109c49c90a45))
* fix: correct bun/pnpm native metadata storage capabilities ([f08d0e0](https://github.com/lockgraph/lockgraph/commit/f08d0e01df8f90b233390af7d41a155c0469b354))
* fix: align assessed metadata drops with the strict structural allowlist ([a2d4ab5](https://github.com/lockgraph/lockgraph/commit/a2d4ab59d3b21db68750ee6b89d84a33a888f2c4))

## [0.1.1](https://github.com/lockgraph/lockgraph/compare/v0.1.0...v0.1.1) (2026-07-17)

### Fixes & improvements
* fix(yarn-classic): reparse governed bindings with declared override context ([386b865](https://github.com/lockgraph/lockgraph/commit/386b86538bf99b4bbdba03b15764e126f00c680b))
* fix: omit empty-after-projection tarball payloads from strict snapshot ([17898c9](https://github.com/lockgraph/lockgraph/commit/17898c99a8c0c5da27e8c3dcf50b5e43dffb26ae))
* refactor(yarn-berry): decompose parse/stringify/enrich into named phases ([4e96776](https://github.com/lockgraph/lockgraph/commit/4e96776c1f6947be73eb4deed04545da2455a3ef))
* fix: reclassify unprojectable overrides as recoverable, not irreducible ([fcd62ba](https://github.com/lockgraph/lockgraph/commit/fcd62ba4aa79ce173fce2951f6b554302f4c2865))
* fix: stamp berryChecksumCacheKey on prefix-era refurbish fill ([f64122c](https://github.com/lockgraph/lockgraph/commit/f64122cf31213dca90822ef230361ae4ffd76300))
* fix: reclassify frozen-clean metadata drops via structural-expected allowlist ([9979d6a](https://github.com/lockgraph/lockgraph/commit/9979d6ab754b5399400cdcb8fcbbd726e03f0c3a))
* fix: strict-clean registry-minted nodes through yarn-classic projection ([5279629](https://github.com/lockgraph/lockgraph/commit/52796292246e1afeb191bbf2ace9d6ac59b5bc42))
* refactor(pnpm): decompose parse/stringify/enrich into named phases ([dad4349](https://github.com/lockgraph/lockgraph/commit/dad43498f772e30f9db908fe0bed59b62b616eeb))

## [0.1.0](https://github.com/lockgraph/lockgraph/compare/undefined...v0.1.0) (2026-07-15)

### Fixes & improvements
* docs: describe limitations ([ff95a6a](https://github.com/lockgraph/lockgraph/commit/ff95a6a588aee2639a79e384366ab3dabc44f2f1))
* fix(modify): fail-closed on lost adapter sidecar + orphan tarball GC ([cdeaec9](https://github.com/lockgraph/lockgraph/commit/cdeaec911a7a8349e6448876406cbfbdaec7c221))
* fix: restore Node 14 floor in completeness (replaceAll, Object.hasOwn) ([2df2f2f](https://github.com/lockgraph/lockgraph/commit/2df2f2fa78238cae40a917061024186de1e438c2))
* refactor(size): dedupe adapter GC + prune d.ts + type-wrapper aliases ([8a3f5fd](https://github.com/lockgraph/lockgraph/commit/8a3f5fddfba27370c05fcf88afa8703656a72b40))
* fix(oracle): isolate Windows per-user config roots for frozen bookends ([25f4f86](https://github.com/lockgraph/lockgraph/commit/25f4f86550e64e967ce4e17c2e2e5b39fb6313e9))
* refactor(api): typed format-dispatch boundary in api/, index as facade. ([85cff90](https://github.com/lockgraph/lockgraph/commit/85cff9081695d314d6ec65383fdfdf7444216763))
* docs: accept ADR-0038 and align frozen-lifecycle wording ([622d62b](https://github.com/lockgraph/lockgraph/commit/622d62bc61992593d3e3c6dadbfd3007f115ea16))
* docs: simplify convert flow ([fee0f27](https://github.com/lockgraph/lockgraph/commit/fee0f27e2a956cd7eff9ace4f41feef02a4d4220))
* fix(fixtures): keep generation diagnostics local ([e59c3c2](https://github.com/lockgraph/lockgraph/commit/e59c3c21b88e847418042cc4c58fd146970ff6d1))
* fix(pnpm): preserve workspace peer variants ([a974f45](https://github.com/lockgraph/lockgraph/commit/a974f458d41b600dc3a88881f4120eb8052d027e))
* fix(pnpm): frozen-clean top-level carriers, importer alias-collision, YAML quoting ([8463235](https://github.com/lockgraph/lockgraph/commit/84632359d11b3df7c126e1fddc51fc3f7c70b735))
* fix(pnpm-v5): carry the top-level overrides: block — frozen-clean for pnpm 6–7 ([040b570](https://github.com/lockgraph/lockgraph/commit/040b570b90a52d4698bc7cd6e9fd67046a328bd0))
* fix(npm): drop non-native packages[""].overrides emit — overrides are manifest-only (INTEROP_OVERRIDE_NOT_PROJECTED) ([80e245d](https://github.com/lockgraph/lockgraph/commit/80e245dc0d4450e9086d82577704f21da5dae46b))
* fix: promote yarn's resolved#<sha1> checksum to npm/pnpm/bun integrity (frozen-clean) ([4474b79](https://github.com/lockgraph/lockgraph/commit/4474b79b4a8be8cfb3ef833b23649607a24db2ab))
* fix(yarn-classic): keep an external-name-colliding workspace member; add npm 12 support ([4a5cd4e](https://github.com/lockgraph/lockgraph/commit/4a5cd4e2f1f7e29d40d23c5dbde38a52b4e36238))
* docs: add CONVERT.md conversion reference; document overrides lock-persistence per PM ([f98e16c](https://github.com/lockgraph/lockgraph/commit/f98e16cfa5c522d5b8bb45e39a143141ae629e25))
* fix(yarn-classic): synthesize independent workspace members from manifests (idempotent enrich, no .lockfile- leak) ([337b64e](https://github.com/lockgraph/lockgraph/commit/337b64e8ea5969d367ce8d3fcef9d64bb7f3b495))
* fix(yarn-classic): surface the multi-member member-dep gap as a warning ([9c5f1be](https://github.com/lockgraph/lockgraph/commit/9c5f1be284f73ae6ff2d31618cde0e8a8b25f29a))
* fix(convert): byte-identical npm emit + yarn-classic root synthesis + synp coverage ([de9aac8](https://github.com/lockgraph/lockgraph/commit/de9aac8148385e708d654626492e18fd45a8fbf2))
* refactor(complete): constraint ctx uses the configured registry client (drop bare ctx.limit); capture manifest type/exports ([56ac07b](https://github.com/lockgraph/lockgraph/commit/56ac07b5c17530e835f2f3c43d837e94ae77cd74))
* perf(complete): parallel packument prefetch, bounded by registry limit ([efbe653](https://github.com/lockgraph/lockgraph/commit/efbe65386108a4eebaef470ba7c0525c67a790fd))
* fix(yarn-classic): preserve the declared entry-key descriptor across an in-range version bump ([e0e3774](https://github.com/lockgraph/lockgraph/commit/e0e3774f8cd9258d544924de5ac9f84c0bdb535a))
* fix(yarn-classic): rehost minted resolved URLs to the scope's registry ([861f858](https://github.com/lockgraph/lockgraph/commit/861f85855e7cfe61046e5629171912606396e16d))
* fix(yarn-classic): carry the resolved#<sha1> fragment on minted nodes ([e10849d](https://github.com/lockgraph/lockgraph/commit/e10849dabff6af38b7467e2a207cdabe2ed742db))
* fix(berry-checksum): calibrate per-lock — pure-JS cacheKey 9 + container entry order ([3678e5e](https://github.com/lockgraph/lockgraph/commit/3678e5e0f962dfea39c66c5ddc88ef62df5aecf5))
* fix(berry-checksum): reproduce yarn `mixed` cache zips via libzip by normalizing the entry mode ([2dec1cc](https://github.com/lockgraph/lockgraph/commit/2dec1cc4601b1c65746aa60b3b7716944a041238))
* fix(enrich): defer berry checksum under compressionLevel:mixed ([a0105e1](https://github.com/lockgraph/lockgraph/commit/a0105e117e8b68c1d8516861e4867f9a4526a0ea))
* fix(modify): carry peer blocks through replaceVersion/addDependency + unify the three packument→payload projections ([888275a](https://github.com/lockgraph/lockgraph/commit/888275aacb8f920ff2193236822bb8d225ef411f))
* fix(yarn-berry): frozen-clean completion for platform packages — compose conditions/peers ([7c690e0](https://github.com/lockgraph/lockgraph/commit/7c690e09fd9ac66b592b5d676be6e51165fc62b4))
* fix(yarn): carry the bare-resolution pin on the completed edge (overrideRange) ([4b40659](https://github.com/lockgraph/lockgraph/commit/4b40659d37dd8d6ffed86d8556c04a9fa18fbe23))
* fix(yarn): collapse a bare-resolution's completed descriptor to the pin (frozen-clean) ([f7cb73c](https://github.com/lockgraph/lockgraph/commit/f7cb73c2abb96ca2ffa016732771bcb1f9d76ebf))
* fix(npm-3): align stringify field order with npm ([d272b61](https://github.com/lockgraph/lockgraph/commit/d272b61f5bdc23257d78a2b6d09b3f4bb214abd8))
* docs(registry): describe advisories api ([d617724](https://github.com/lockgraph/lockgraph/commit/d6177249ad59940304035d1ac1e90b010c8f6d96))
* fix(yarn-berry): emit a string bin under the unscoped command name ([6dd81d8](https://github.com/lockgraph/lockgraph/commit/6dd81d832de1935169819e053f41a2e2218afd77))
* fix(yarn-berry): retire pruned-consumer descriptors from entry keys ([42455f5](https://github.com/lockgraph/lockgraph/commit/42455f5f57ab92f1f6175e128fa4972df6570523))
* fix(yarn-berry): maintain entry-key descriptor sidecar across edge mutations ([74cb217](https://github.com/lockgraph/lockgraph/commit/74cb217e13009316d143b656f75fe74004a55cec))
* fix(complete): dedup a new edge against an existing descriptor binding ([d56f8ab](https://github.com/lockgraph/lockgraph/commit/d56f8ab06d4a036497bd082f0ab3289b5e8de11e))
* fix(enrich): refurbish defers bare-era (yarn 2.x/3.x) checksums — never fabricate a yarn-4 10c0 digest ([bdc4b9b](https://github.com/lockgraph/lockgraph/commit/bdc4b9bd272740ad45acdaa0847bd087c7964165))
* perf(enrich): parallelise refurbish recompute + cached-checksum fast path (TarballSource.berryChecksum) ([e7a030f](https://github.com/lockgraph/lockgraph/commit/e7a030f54a0922cfe1b1ec5aacebd6c0c0133f87))
* fix(enrich): refurbish skips patched nodes — no setTarball on a sentinel ([d837909](https://github.com/lockgraph/lockgraph/commit/d837909df265a4a46979a48521d65c7ec2ab576e))
* fix(optimize): preserve patch-bases in GC — keep a bare @npm base while its @patch variant is live ([db2624c](https://github.com/lockgraph/lockgraph/commit/db2624c38e334ceb677f796e69a82e2564d272f0))
* fix: completion incremental contract + optimize rootless-graph guard ([9fb36f2](https://github.com/lockgraph/lockgraph/commit/9fb36f2ceb8e5ff6bdb26a233bedb0157ebca325))
* refactor: trim redundant comments ([ad7d2fc](https://github.com/lockgraph/lockgraph/commit/ad7d2fc4214b0e47155be59734615126adb6e3dc))
* fix(complete): completeTransitives skips a transitive node's devDependencies ([20bddbe](https://github.com/lockgraph/lockgraph/commit/20bddbe502b3c45188864e96c7f9e698959836d7))
* docs(spec): cross-format +src= emit projection + yarn-classic source-fork quirk ([90e18c3](https://github.com/lockgraph/lockgraph/commit/90e18c38635fc96b59c3091a9e348c641ac3cf77))
* fix(convert): yarn-berry→npm emits valid resolved URLs (no leaked locator); file: .tgz ::locator keeps linkType hard ([990a094](https://github.com/lockgraph/lockgraph/commit/990a094df0b2365e3b032de5de14a28052022f88))
* fix(yarn-berry): synthesise valid :: ([](https://github.com/lockgraph/lockgraph/commit/622951e))
* fix(yarn-classic): source-forked siblings survive emit ([6f68292](https://github.com/lockgraph/lockgraph/commit/6f68292399671ee95a4c7cceaff268289dc29900))
* docs(spec): promote pm + registry reference families; refresh all statuses ([96a8435](https://github.com/lockgraph/lockgraph/commit/96a8435fb925b0024f8a791e4d5de3c0bd4bd470))
* fix(yarn-berry): `::` bind modifiers fork NodeId — no IRREDUCIBLE_LOSS crash ([f16b6b1](https://github.com/lockgraph/lockgraph/commit/f16b6b13fffa56594fd7667d846f29905e709312))
* refactor(registry): rename fs cache adapter to cache-yarn-berry ([8065aa9](https://github.com/lockgraph/lockgraph/commit/8065aa9d0b30551f65aa862aaa1bff8b4198e11e))
* refactor(lockgraph): numeric F refs, ck in integrity, drop carries ([f03c7f5](https://github.com/lockgraph/lockgraph/commit/f03c7f581bc3b995979343aabc83c4a09356160e))
* docs(spec): authoritative integrity model + per-PM integrity notes ([cc0d861](https://github.com/lockgraph/lockgraph/commit/cc0d861fdaf488536792e2ec40f53fe7d261be01))
* fix(bun-text): round-trip overrides/trustedDependencies/patchedDependencies ([e641057](https://github.com/lockgraph/lockgraph/commit/e64105776d057d032223fff317596044b2cdcecb))
* docs: mention snapshot channel ([b3d4bf1](https://github.com/lockgraph/lockgraph/commit/b3d4bf1a2419d2fd111d8553a588f715e5190a36))
* fix(yarn-classic): sort entries by first descriptor content, matching yarn (not the quoted key line) ([155ebb2](https://github.com/lockgraph/lockgraph/commit/155ebb237d7ec28f42513679a6460cd5b3ecc437))
* fix(yarn-classic): emit dist-tag dep values bare, matching yarn's maybeWrap (not over-quoted) ([ebff9d3](https://github.com/lockgraph/lockgraph/commit/ebff9d333381099810649b329b7f061da60a10dc))
* fix(yarn-classic): preserve dependency refs to absent packages verbatim (round-trip data loss) ([bac71c5](https://github.com/lockgraph/lockgraph/commit/bac71c5dea1efa6bd834a6b6a5ce9fa8c3fdde02))
* fix: carry adapter sidecars across identity-preserving rename mutations ([3e703bb](https://github.com/lockgraph/lockgraph/commit/3e703bb649cc6bd0be0f8fb902079931ebb44159))
* fix(yarn-berry): preserve GitHub-shorthand ranges verbatim + wrap long keys with YAML explicit-key ([b3815d2](https://github.com/lockgraph/lockgraph/commit/b3815d20c96144fda4fe66b5f1ce91e337dbc508))
* fix(yarn-berry): emit linkType soft for filesystem-in-place sources (link:/portal:/file-dir) ([ed4e7e2](https://github.com/lockgraph/lockgraph/commit/ed4e7e2d2faafb517c128b14c95674d2b7dbfd6a))
* fix: discriminate same name@version from different non-registry sources ([04887f4](https://github.com/lockgraph/lockgraph/commit/04887f4e321fe16ec4f9e11c331b00023ad8e0bf))
* fix(yarn-berry): emit per-entry fields in yarn's real order (checksum, conditions, languageName, linkType) ([9e656b7](https://github.com/lockgraph/lockgraph/commit/9e656b777e9e72ed1f5c727301a8e4109de9b941))
* fix(yarn-berry): stop synthesizing the resolved exact-version descriptor into entry keys ([d512ecf](https://github.com/lockgraph/lockgraph/commit/d512ecf76968a74e2a128fae15031f7920775a9d))
* fix(yarn-berry): preserve dependency refs to absent targets verbatim (round-trip fidelity) ([143a4ff](https://github.com/lockgraph/lockgraph/commit/143a4ffbc84fb27f0e7a2c59b2db10753ebcb9ea))
* fix(yarn-classic): quote entry-key descriptors per-descriptor, matching yarn 1 (was whole-key quoting) ([57255b0](https://github.com/lockgraph/lockgraph/commit/57255b03328d0efbf9ef1424a32bfecda861c911))
* fix(yarn-berry): match yarn's exact SYML scalar-quoting rule (stop over-quoting) ([e938e20](https://github.com/lockgraph/lockgraph/commit/e938e20a6aa8da2bce07936f3c24475524534bd6))
* fix(yarn-classic): parse quoted multi-hash integrity, de-alias npm: entries, structural detect fallback ([9b23bf6](https://github.com/lockgraph/lockgraph/commit/9b23bf6930649be04a8ff880ba3659818ea5dcba))
* fix(yarn-berry): emit dependenciesMeta/peerDependenciesMeta booleans bare ([a20afe7](https://github.com/lockgraph/lockgraph/commit/a20afe7afdb42999c57a3a7a26710b99b39bbd5f))
* fix(yarn-berry): emit dependenciesMeta/peerDependenciesMeta booleans bare ([5d88ecc](https://github.com/lockgraph/lockgraph/commit/5d88ecc491ee9e38a475729d2a4efd858ba12131))
* fix(yarn): resolve range/resolutions-pinned descriptors to their node (descriptor→node ladder) ([3aea1e6](https://github.com/lockgraph/lockgraph/commit/3aea1e6481f8463da72668a3cd6327e79cb1cb14))
* docs(spec): self-contained format specs — relocate normative rules to published _common.md ([2a1d009](https://github.com/lockgraph/lockgraph/commit/2a1d0091ed11be4b6467adffb5862df154129b51))
* fix(yarn-berry): preserve link:/portal: ::locator= descriptor on emit (no bare duplicate) ([01601f4](https://github.com/lockgraph/lockgraph/commit/01601f4174d19f06693353e27a37b5d10fe08045))
* fix(yarn-berry): resolve patch: descriptor edges to the patch node ([b77d75e](https://github.com/lockgraph/lockgraph/commit/b77d75e733aa7dfea71c7c68fa39c84b1daf7bef))
* fix(yarn-classic): accept relative file/link/portal resolved + clean-reject malformed locks ([3ed3545](https://github.com/lockgraph/lockgraph/commit/3ed354572c2c68538c879e75704937ebf2e2997d))
* fix(yarn): preserve berry checksum cacheKey + emit non-https git resolved ([40087d5](https://github.com/lockgraph/lockgraph/commit/40087d5dfefe740baae64d0adef44ed86ab7e264))
* fix(yarn-berry): disambiguate file:-alias from registry entry at same name@version ([8313e39](https://github.com/lockgraph/lockgraph/commit/8313e3912609d58dfbd01cd8383aa540590fe255))
* fix: parse entry right after header (yarn-classic) + seal permits local→workspace edges ([728a6e8](https://github.com/lockgraph/lockgraph/commit/728a6e811b8077dbaac6f5758b9cfa303de2a494))
* fix(yarn-classic): accept git resolved URLs + merge duplicate descriptors ([95214f4](https://github.com/lockgraph/lockgraph/commit/95214f46c1519838dcbd1e41983cfff8d656b32c))
* docs: update usage examples ([b69029b](https://github.com/lockgraph/lockgraph/commit/b69029babfb4bf5f15b24886aa549a4e73280e4d))
* docs: update status ([03ec922](https://github.com/lockgraph/lockgraph/commit/03ec922ca1d2c80d627cba25510a653847dd8082))
* docs(spec): pnpm peer-virtualisation in snapshot keys ([5b08958](https://github.com/lockgraph/lockgraph/commit/5b08958df443dc371b61b6f649d26d8daebfb6a9))
* fix(yarn-classic): tolerate + round-trip legacy `uid` (unknown scalar fields) ([84f778f](https://github.com/lockgraph/lockgraph/commit/84f778f72000ea16dd633291ba138329ad30a30b))
* fix(pnpm): round-trip libc, deprecated, transitivePeerDependencies, peerDependenciesMeta ([cf4fe03](https://github.com/lockgraph/lockgraph/commit/cf4fe03e6edaaba26138164ec8186c9d4d1c22e8))
* fix(pnpm): keep v9 hashed peer-set tokens as opaque identity discriminators ([0bf7044](https://github.com/lockgraph/lockgraph/commit/0bf7044c644e91c48cc5146ea693dad1cccb9f26))
* fix(pnpm): preserve nested peer suffixes in v9 node identity ([3027bfa](https://github.com/lockgraph/lockgraph/commit/3027bfaf91a0bd4a1bd83390603a5301b06c8ba0))
* fix(pnpm): preserve top-level catalogs: block on round-trip ([0cdf692](https://github.com/lockgraph/lockgraph/commit/0cdf692b0b1a6bbfd48f6175a8a85fefccc39052))
* fix(npm): emit workspace link iff not extraneous ([a65f1b6](https://github.com/lockgraph/lockgraph/commit/a65f1b63d98387150ef41eafe2d8110eef68bc13))
* docs: npm L3 layout generator — multi-strategy projection ([21044a7](https://github.com/lockgraph/lockgraph/commit/21044a7d23e5150e43024ef28fc6fc06a6349f45))
* docs: accept — npm install-path round-trip cache ([cc093bd](https://github.com/lockgraph/lockgraph/commit/cc093bd9d6a1e37579680304752b20ba220d31a1))
* docs(adr-0026): layout attribution carrier — L3 round-trip slice ([82782ce](https://github.com/lockgraph/lockgraph/commit/82782cec5242ba2736ebfc996f5a83221fde170a))
* fix(pnpm): resolve sub-dir-published workspace peer in seal ([9edbfdf](https://github.com/lockgraph/lockgraph/commit/9edbfdf7123be1982353859a0a4f11c46ba92db1))
* fix(yarn-classic): bare dep values + BOM/header-only detect ([c853bb9](https://github.com/lockgraph/lockgraph/commit/c853bb965d22131ffb66ebb8766df0ea03c1c807))
* refactor(npm-1): dedup-key delimiter as Unicode escape, not a raw NUL byt ([37370cf](https://github.com/lockgraph/lockgraph/commit/37370cffef955c832fbaf26203e5b4c0f8b31df3))
* docs(adr-0025): override exposure — overridesOf(graph) accessor ([94e226e](https://github.com/lockgraph/lockgraph/commit/94e226e3639163b2300a7a5c5215007e02a915d9))
* fix(pnpm): resolve workspace-peer tokens + dedup peer/dep edges ([6be47ee](https://github.com/lockgraph/lockgraph/commit/6be47ee23cc612e3d8bc2107438cf82255e6f1b4))
* fix(npm): skip uninstalled optional-dependency placeholder ([1e9aace](https://github.com/lockgraph/lockgraph/commit/1e9aace75aad3a3e7b7ca60cf8f51a5f44d8a69a))
* fix(pnpm): depth-0 split for nested transitive peer segments + 4 exotic fixtures ([3d46781](https://github.com/lockgraph/lockgraph/commit/3d4678142736538aa20564b08811f56693694397))
* fix(adapters): cross-PM real-world hardening — npm/bun/pnpm canary bugs ([d4fde43](https://github.com/lockgraph/lockgraph/commit/d4fde43469c9a54bfc42d789012b69be63e323d5))
* fix(yarn-syml): parse YAML explicit `? key` / `:` block-mapping ([63b9b5c](https://github.com/lockgraph/lockgraph/commit/63b9b5c7ba6f804f239d0f7689ba97d263009c6e))
* fix(yarn-berry): resolve link:/portal: dep edges via locator-qualified specIndex ([141eaba](https://github.com/lockgraph/lockgraph/commit/141eaba6e4eb87742bd360a5b45526bca9ee75a2))
* fix(graph): permit published-self-link workspace incoming edges ([f68b6cd](https://github.com/lockgraph/lockgraph/commit/f68b6cd362afa02715515ce91fae416f4dda2a60))
* fix(yarn-berry): edge alias identity + link: NodeId + v10 adapter ([d8029e5](https://github.com/lockgraph/lockgraph/commit/d8029e5682f58c6c4e6c6c158f958daee851ca42))
* fix(modify): close Phase B residue — modify() orchestrator + ModifyResult union + signature fixes ([8aae78d](https://github.com/lockgraph/lockgraph/commit/8aae78dba52848e23a8826b73ebe888d23b33aa2))
* docs: update pic ([3b392a1](https://github.com/lockgraph/lockgraph/commit/3b392a1dc254267091b0b788f49e7c650c280398))
* fix(yarn-classic): emit strict header on empty graph ([1ea1663](https://github.com/lockgraph/lockgraph/commit/1ea1663a65cf779afac3fa36f1f94fa195016402))
* fix(yarn-classic): preserve manifest-derived dev edges across classic → berry ([6c347fa](https://github.com/lockgraph/lockgraph/commit/6c347fa00b84d16c0500a5568179a797742908fd))
* refactor(interop): split _runtime/_helpers, typed contract discriminants ([bd2e8e2](https://github.com/lockgraph/lockgraph/commit/bd2e8e22f0bf0b593c268bd818ff7900bb97d4e5))
* docs(yarn-berry): add emit sections to v4/v5/v6 specs ([11c424e](https://github.com/lockgraph/lockgraph/commit/11c424ee36fdfcda7619ffde42f02a67528387cc))
* fix(yarn-berry): pre-v9 family r1 ([3b84f2d](https://github.com/lockgraph/lockgraph/commit/3b84f2d285600cfb66de66ce1edbd2b127037964))
* fix(yarn-berry): tighten patch fragment degeneracy routing ([33450bd](https://github.com/lockgraph/lockgraph/commit/33450bdb9cfa5f14cbfc0258869b64cc9dd7e753))
* fix(yarn-berry): tighten patch fragment degeneracy routing ([52c2ad6](https://github.com/lockgraph/lockgraph/commit/52c2ad61f3a427eb2d3a47748d8b5041410e75ff))
* fix(yarn-berry): close r3 follow-up FIXIT routing ([3b1b401](https://github.com/lockgraph/lockgraph/commit/3b1b401b022db9cb32b71c149e16647a2e284b66))
* docs(spec): track spec/formats/, initial check-in + yarn-berry patch ([01f38f5](https://github.com/lockgraph/lockgraph/commit/01f38f5a24e93742b4675e7d9ce3a043098c1aae))
* docs: scope bun-binary to detect-only ([2db2550](https://github.com/lockgraph/lockgraph/commit/2db255078bb25ac943e485199882e28ba259abcc))
* refactor(graph): tarball payload graph-level ([820fbfa](https://github.com/lockgraph/lockgraph/commit/820fbfa42e121f92b9947726f200a159f952813d))
* docs(readme): rewrite around the new parse/stringify contract ([34c78d3](https://github.com/lockgraph/lockgraph/commit/34c78d367f010b14ebf1af97b58af208dffda9ad))
* docs(schemas): add sources section with permalinks ([b89f778](https://github.com/lockgraph/lockgraph/commit/b89f7784512f2039ec2a9a4b0ab097560d5d14a4))
* docs: add SCHEMAS.md ([e9e0dec](https://github.com/lockgraph/lockgraph/commit/e9e0dec3172e8a5bb2d564fd0d26767ca7be465a))
* fix: define `require` for vendor bundles ([aa3aa7d](https://github.com/lockgraph/lockgraph/commit/aa3aa7dab7859fd6469dc5bee8ff57642d624e8c))
* fix(yarn): use pkg json data to resolve dep types ([5c6435d](https://github.com/lockgraph/lockgraph/commit/5c6435d272065ff5e3125aabc1530d9ce065ba95))
* docs: formatting ([97ea385](https://github.com/lockgraph/lockgraph/commit/97ea385156594a108accaf49113272aeba3e4924))
* docs: formatting ([24f4000](https://github.com/lockgraph/lockgraph/commit/24f4000f39504a6b67f5dc75d5d59cfdc5c3d05b))
* fix: assert lockfile presence on parse ([056b8ed](https://github.com/lockgraph/lockgraph/commit/056b8edb23cff719be0b065377a43f9746e26413))
* fix: set exit code in CLI ([6a18354](https://github.com/lockgraph/lockgraph/commit/6a18354c372d3a9009db103cbb12a497c0e0e648))
* docs: fix CLI example ([a2fa6d1](https://github.com/lockgraph/lockgraph/commit/a2fa6d1aa5e11143c32b470b01bfd0be53d700e2))
* fix: exclude preudo root entries from walking, add rangeMap to analyzer, handle `semver:` as `npm:` alias for range matcher ([ce0197e](https://github.com/lockgraph/lockgraph/commit/ce0197e2fe43c16b7ea9166303674a449b4d4235))
* fix(yarn-classic): pick root entry devDeps and optDeps ([7232de9](https://github.com/lockgraph/lockgraph/commit/7232de97afdc75f20bab27a4b33e76aa0e2b38af))
* docs: update npm aliases support status ([cc5671f](https://github.com/lockgraph/lockgraph/commit/cc5671fc5a1743dd903e4a410c75b7f4207b544f))
* docs: add some refs ([573b583](https://github.com/lockgraph/lockgraph/commit/573b5832ead6642f2d09863c87663fe8b9d7e21d))
* docs: add npm deps spec ref ([ad95efd](https://github.com/lockgraph/lockgraph/commit/ad95efd73d2ffb95bcb34fc7489431b9c156ab30))
* docs: formatting ([45657de](https://github.com/lockgraph/lockgraph/commit/45657de1c8de4b856833cc66e32ef731e8f43c5c))
* fix(yarn-classic): provide support for pkg aliases ([5b04dd0](https://github.com/lockgraph/lockgraph/commit/5b04dd0b6591eabb2140be43ed15fa477796ed4c))
* docs: add ref protocol examples ([047f7b2](https://github.com/lockgraph/lockgraph/commit/047f7b249c1fb151cad2d9fd83eda2a5faccf350))
* docs: format types examples ([751e95f](https://github.com/lockgraph/lockgraph/commit/751e95f77edd24eba604ca43fe2c158bf69d3158))
* docs: mention pkg.json resolutions ignorance ([3472ba8](https://github.com/lockgraph/lockgraph/commit/3472ba82f97e46349aacbfc4d39ca8d3c11b5bf2))
* perf(npm-3): optimize getClosestPkg helper ([1cdf7c8](https://github.com/lockgraph/lockgraph/commit/1cdf7c8b26707ce1907a69bfff42d9334bcb8951))
* docs: update protocols description link ([8b64723](https://github.com/lockgraph/lockgraph/commit/8b647237a83ca55c03010acf601a0533fa756b14))
* docs: add some comments ([e6a831c](https://github.com/lockgraph/lockgraph/commit/e6a831cd86b43a7ce53739a5dcba63582e1d31f8))
* refactor: enhance debug util ([7dd0aab](https://github.com/lockgraph/lockgraph/commit/7dd0aab6a5d5b2b378b77449d271839c562ad24c))
* docs: copyedits ([aa8f4f2](https://github.com/lockgraph/lockgraph/commit/aa8f4f2f00d7fdfd6347e4ba96cdb6e1983a3653))
* docs: mention the-ultimate-guide-to-yarn-lock-lockfiles ([9be6b1d](https://github.com/lockgraph/lockgraph/commit/9be6b1d87fdefa98c1b0702d17dc27f6ba15a4b8))
* docs: add some refs ([472088b](https://github.com/lockgraph/lockgraph/commit/472088be63d109f68d5eb6c97cb7a82f444b40fb))
* refactor: introduce TSource type ([f3284c6](https://github.com/lockgraph/lockgraph/commit/f3284c6a6eabfca6fd234acc92f3e11082457c70))
* docs: mention limited ws protocol support ([302f252](https://github.com/lockgraph/lockgraph/commit/302f252abb51975a8de7cc9a5cb022c763e1f94b))
* refactor: tweak up snapshot idx api ([9185c6c](https://github.com/lockgraph/lockgraph/commit/9185c6c485b826dfbbf7919f3c8ff6288fc8728b))
* refactor: rm idx.prodDeps in favor of idx.roots.deps and idx.prod ([de1a421](https://github.com/lockgraph/lockgraph/commit/de1a421ecf160978b4c70542b305fd7022d1dec0))
* fix: fix npm3 api ref in parser ([463f8e0](https://github.com/lockgraph/lockgraph/commit/463f8e01d12156f567d98976eb1f3dd04f36d792))
* fix(common): let integrity field be empty ([6857af4](https://github.com/lockgraph/lockgraph/commit/6857af47090b21ad582b8cf847eb79fe95229828))
* docs: mention yarn berry version range ([bf392fb](https://github.com/lockgraph/lockgraph/commit/bf392fb7b758e4b03f18e1efa21b3895110d7df2))
* fix(npm3): add semver check to getClosestPkg searcher ([32c488a](https://github.com/lockgraph/lockgraph/commit/32c488a63d9e3bfe7b5a018943b1aea6962b15f8))
* refactor: rename `yarn-1` to `yarn-classic` ([1f0360e](https://github.com/lockgraph/lockgraph/commit/1f0360e32754ee449b0aae5295111270f573f21d))
* refactor: use TSnapshotIndex as the only preformat input ([d1c29d5](https://github.com/lockgraph/lockgraph/commit/d1c29d589551354e6284c4734b1f48f28e786c66))
* refactor: separate `preformat` helpers ([43f3991](https://github.com/lockgraph/lockgraph/commit/43f399188213895923ceba1cba004c3f4d4d0d83))
* refactor(npm-1): allow preformat to reuse idx if passed ([d8ed3f2](https://github.com/lockgraph/lockgraph/commit/d8ed3f21b5d7d3588af17a39665cc1e5228a4da6))
* refactor: redefine `TSnapshot` as a map ([bef69dd](https://github.com/lockgraph/lockgraph/commit/bef69ddbfe76ad88bd9767cdb3706385f572488b))
* refactor: inject all extra fields to `TLockfileEntry` ([d00daff](https://github.com/lockgraph/lockgraph/commit/d00daff7125921b8a9c4706879dd5eeb2c2b0eda))
* refactor: unify internal parse/format contracts ([88d89a5](https://github.com/lockgraph/lockgraph/commit/88d89a5c365eedc44fcd3b570d77cfb47368e2f3))
* refactor: minor npm-1 preformat tweak ups ([48ba68a](https://github.com/lockgraph/lockgraph/commit/48ba68a42118d1b353893367dd365dd259f20e65))
* refactor: use snapshot idx to format npm-1 ([189bb74](https://github.com/lockgraph/lockgraph/commit/189bb74117c5b749dde6f2f079df7f5bce743001))
* refactor: separate `parse` and `format` helpers ([cd5a28f](https://github.com/lockgraph/lockgraph/commit/cd5a28fdb437001d5d0bcef92a504e4876de5fe1))
* docs: update usage example ([912c906](https://github.com/lockgraph/lockgraph/commit/912c90608cf22964cc51529da55ffc91671de771))
* perf: optimize index ([e317d1d](https://github.com/lockgraph/lockgraph/commit/e317d1d517ddf01ba70e7313e5a862c1d0df088d))
* docs: mention npm meta v3 ([174bc01](https://github.com/lockgraph/lockgraph/commit/174bc012e0963bf46e665dc186ce2d7f5631389a))
* docs: copyedits ([fc28270](https://github.com/lockgraph/lockgraph/commit/fc2827064c701077742e1b804b162f3b00fb3e14))
* docs: mention supported protocols ([122ad83](https://github.com/lockgraph/lockgraph/commit/122ad838d6ecbe6b727a8f47e1ef961582fc58f2))
* refactor: separate `common` and `utils` helpers ([ce98ef0](https://github.com/lockgraph/lockgraph/commit/ce98ef0ab7402beb9c0a7b3c0b9cfd90fead65f2))
* docs: sync docs with impl ([3cb5d22](https://github.com/lockgraph/lockgraph/commit/3cb5d22519159aa0013955983e49ea8a59d28394))
* refactor(npm1): separate index helpers ([6721dac](https://github.com/lockgraph/lockgraph/commit/6721dac39a824c861dcfd0e128fce88061fc4349))
* fix(npm1): handle recursive deps ([7dd1d27](https://github.com/lockgraph/lockgraph/commit/7dd1d27b40003552a732e3f2a3e12c2afda39686))
* refactor: check v on dep bubbling ([3905d3b](https://github.com/lockgraph/lockgraph/commit/3905d3be057544d7294d0045d8451365e09cac91))
* fix: handle multiple integrity for yarn-1 ([75f25f0](https://github.com/lockgraph/lockgraph/commit/75f25f032df387915d12a4221599cbbd43d86ce8))
* docs: update examples ([c0363b5](https://github.com/lockgraph/lockgraph/commit/c0363b549a911a4ea62d7f9401990b8dcf0eb160))
* docs(readme): add `format` usage example ([a89352c](https://github.com/lockgraph/lockgraph/commit/a89352cce816d6df189fb7232fec7569bb450695))
* docs(readme): add basic description ([8754f61](https://github.com/lockgraph/lockgraph/commit/8754f616f7cd05e587b8271b2a8b53e1fd86ca38))

### Features
* feat(frozen): certify native frozen-install acceptance ([b74f9e7](https://github.com/lockgraph/lockgraph/commit/b74f9e77cf2aa3101e455bf484587d0a47c0c7b8))
* feat(convert): add composite-input convert orchestrator ([4435c79](https://github.com/lockgraph/lockgraph/commit/4435c79d051f7ee482ad278cfb7f2f0b6d164366))
* feat(enrich): add target-aware enrichment facade ([816be13](https://github.com/lockgraph/lockgraph/commit/816be13a5d5c3da0dc21f08cbaaf2cf21b339f9a))
* feat(enrich): add package-metadata hydration ([68d8dd7](https://github.com/lockgraph/lockgraph/commit/68d8dd7fc36845fb070829371014c35cec463edb))
* feat(completeness): add certified project conversion ([ae08de5](https://github.com/lockgraph/lockgraph/commit/ae08de584ecc46296eac522146a585809429755e))
* feat(completeness): assess canonical package metadata ([bcea386](https://github.com/lockgraph/lockgraph/commit/bcea386e5e3b65b6bc06abd7ece1a76e23f00199))
* feat(completeness): add verified project companion projection ([197512b](https://github.com/lockgraph/lockgraph/commit/197512b8b3d59a8964fb230407ed7afb7b20eb5f))
* feat(pnpm): restore workspace peer attribution from evidence ([c6239dc](https://github.com/lockgraph/lockgraph/commit/c6239dc0f1557c9deb61982830f999ddd0f5a6b8))
* feat(completeness): add assessed conversion gates ([a31d1fa](https://github.com/lockgraph/lockgraph/commit/a31d1faa369a9ed5ae5782ab55de0438224bfc1f))
* feat(registry): injectable scheduler (limit) seam for API calls ([5e53a91](https://github.com/lockgraph/lockgraph/commit/5e53a9117315fb8a6c5edb3011d68be330edb784))
* feat(complete): opt-in bounded-backtracking discovery ([f7969c1](https://github.com/lockgraph/lockgraph/commit/f7969c1e7203cf71304b743ad639edfdb63895d2))
* feat(complete): node-local engine/license acceptance constraints ([171d9e6](https://github.com/lockgraph/lockgraph/commit/171d9e61ef87d500de0a25a8892b775ca40099ae))
* feat(overrides): honor declared overrides during completion/remediation ([9a57465](https://github.com/lockgraph/lockgraph/commit/9a57465a2b2fa23beef15477fc3a0f00f0011ed8))
* feat(registry): https-only auth attach + reject audit redirects ([5a04196](https://github.com/lockgraph/lockgraph/commit/5a04196cdaca2404cb2057bc81d0febc5a7d92e3))
* feat(registry): config+auth resolution, registryPackages, raw bulk-advisory ([6ed825b](https://github.com/lockgraph/lockgraph/commit/6ed825b032cd69290bc12ac010f56b70f17ac3b3))
* feat(yarn-berry): wire the libzip checksum backend into refurbish ([25277c2](https://github.com/lockgraph/lockgraph/commit/25277c21827fe8f419d62cfe4ea9c4a786658fb9))
* feat(yarn-berry): optional @yarnpkg/libzip backend for cacheKey 9/10 checksums ([c3c9ac8](https://github.com/lockgraph/lockgraph/commit/c3c9ac893b4862ceb9f802dc58b0e0ae5a59a9c4))
* feat(yarn-berry): byte-exact mixed-cacheKey checksums + tsup bundle dedup ([5a32461](https://github.com/lockgraph/lockgraph/commit/5a324619dfb9c386dd9484dd82f230c29c52ea58))
* feat(complete): controllable resolution strategy, default 'highest' for frozen/CI-clean locks ([8e42bf7](https://github.com/lockgraph/lockgraph/commit/8e42bf71581ff14264af1b8d7e9d72e18b287d5f))
* feat(yarn-berry): resolve catalog: descriptors to the unique sibling ([e3a8598](https://github.com/lockgraph/lockgraph/commit/e3a8598d80dd7b31ee31559eeb81e0da5c86d36f))
* feat(complete): reuse existing satisfying versions before fetching latest ([e154fc2](https://github.com/lockgraph/lockgraph/commit/e154fc29f497aff975bb94d5a5a5dd30170e7769))
* feat(enrich): refurbish — zero-dep yarn-berry checksum recompute ([f3057a0](https://github.com/lockgraph/lockgraph/commit/f3057a0a769c3d3d0be7d9a078c9ee568b9a03b9))
* feat: lower runtime floor to Node 14 ([f51c834](https://github.com/lockgraph/lockgraph/commit/f51c834556456b6b53eefb31978146fc30415232))
* feat(lockgraph): two-section dot-path format with pure-identity nodes ([38c38a4](https://github.com/lockgraph/lockgraph/commit/38c38a4cf1915c62b1a7cf55cd2119657aa83ed1))
* feat(lockgraph): self-describing `carries` fidelity-envelope in META ([1acce2c](https://github.com/lockgraph/lockgraph/commit/1acce2c9d1213cdab436d3af8e725e2d9327a77f))
* feat(lockgraph): rework body to a TSV store-the-facts format ([8af1bc9](https://github.com/lockgraph/lockgraph/commit/8af1bc9055326c6db80c4d1137a7bc901677531c))
* feat(lockgraph): native L2-graph serialization format ([ee7cc35](https://github.com/lockgraph/lockgraph/commit/ee7cc353f006cef84b2cd0a5cd66eae044c93e54))
* feat(yarn-berry): round-trip conditions + dependenciesMeta + peerDependenciesMeta ([eb25385](https://github.com/lockgraph/lockgraph/commit/eb253851ce8602c81a1d6aab94286edce4253bf1))
* feat(yarn-berry): reconstruct peerDependenciesMeta on non-yarn → yarn-berry conversion ([d12af9e](https://github.com/lockgraph/lockgraph/commit/d12af9ee352ff498157994f19fa9bfa81586be48))
* feat(integrity): multi-hash carrier with origin tags ([dfbf494](https://github.com/lockgraph/lockgraph/commit/dfbf494a0ebc739889d14c0b20967323e45c18f5))
* feat(pnpm): resolution-graph verifier + alias-on-emit fix ([da8443c](https://github.com/lockgraph/lockgraph/commit/da8443c6e49adf41dc898d162537f8ce5c3c5493))
* feat(npm): replay captured install-path layout ([e556264](https://github.com/lockgraph/lockgraph/commit/e556264f25d61a309686e638c1b464ab955ed384))
* feat(overrides): overridesOf(graph) + manifest capture ([ff2ceec](https://github.com/lockgraph/lockgraph/commit/ff2ceec78bfa9bb503335729992f915976c98ec7))
* feat(npm): lossless lock-borne overrides round-trip ([b92f0a0](https://github.com/lockgraph/lockgraph/commit/b92f0a06e8f38e95542f7ec5f01e267bea44c79d))
* feat(adapters): emit StringifyOptions.overrides per-PM ([4d58d67](https://github.com/lockgraph/lockgraph/commit/4d58d675fec60760e6e32889ab3315bd273783cd))
* feat(recipe): projectOverrides — canonical → npm/pnpm native + loss diagnostics ([13c4514](https://github.com/lockgraph/lockgraph/commit/13c451432e1b02575a4d6fed56b102072b2f1be9))
* feat(recipe): captureOverrides F6 — npm/yarn/pnpm override grammars → canonical ([ae3605d](https://github.com/lockgraph/lockgraph/commit/ae3605d8259e318b7951b8f0dca3df42db498d82))
* feat(overrides): L1 Manifest + OverrideConstraint types + option surface ([58d05d3](https://github.com/lockgraph/lockgraph/commit/58d05d31212f3c9cfc9c6fe095d406aa0b0c5591))
* feat(optimize): mark-and-sweep orphan GC ([d489d76](https://github.com/lockgraph/lockgraph/commit/d489d7668944f3d89b12128e882b1c9b1528f530))
* feat(registry): npm cacache + pnpm store cache adapters ([d3fbf38](https://github.com/lockgraph/lockgraph/commit/d3fbf384d8f584bcc48080a05deaae363c058f84))
* feat(registry): live HTTPS adapter + yarn-berry filesystem cache ([f5101d2](https://github.com/lockgraph/lockgraph/commit/f5101d21e9ead75b4023b1f3326a01a95ec09c65))
* feat: graph modification + tree completion + bugfixes (ADR-0023 ratified) ([a437af1](https://github.com/lockgraph/lockgraph/commit/a437af163c153d269483536d63dad78b96c6e0e4))
* feat: recipe layer + interop matrix + real-world canary ([5d0a68d](https://github.com/lockgraph/lockgraph/commit/5d0a68d321b2e99451eb9e7c3b496537ce74bf61))
* feat(bun-text): standalone adapter — parse / stringify / enrich / optimize ([28c8990](https://github.com/lockgraph/lockgraph/commit/28c89908ec0c5dc9ab230b7e0b818b8302377d19))
* feat(pnpm-v5): standalone adapter + flat-core export widening ([0663539](https://github.com/lockgraph/lockgraph/commit/06635392a3d22b315752b4bc555a9c83e9d39cd4))
* feat(pnpm-v6): standalone adapter + pnpm-flat-core extraction cumulative ([cc0fcdd](https://github.com/lockgraph/lockgraph/commit/cc0fcdda283e3724f46bc35e92cbada2f50738db))
* feat(pnpm-v9): standalone adapter — parse / stringify / enrich / optimize cumulative ([519e0ce](https://github.com/lockgraph/lockgraph/commit/519e0ceffe8c3d0ed61a3c7b253060dfe8b6bf29))
* feat(npm-1): standalone adapter — parse / stringify / enrich / optimize ([2fde27f](https://github.com/lockgraph/lockgraph/commit/2fde27fb90d152f696ab047f52d4d6ec723655dc))
* feat(npm-2): core extraction + dual-mode adapter ([4dcbe5d](https://github.com/lockgraph/lockgraph/commit/4dcbe5d23ed467c70887b05aa1d1f84f1a507d99))
* feat(npm-3):  mutator +  enrich + optimize cumulative ([0b77b07](https://github.com/lockgraph/lockgraph/commit/0b77b07499f45437180765a8136784d9c64cdde9))
* feat(npm-3): parse + stringify standalone adapter ([38b92aa](https://github.com/lockgraph/lockgraph/commit/38b92aaacecc370540b3df29ea08c62148ca3217))
* feat(yarn-classic): optimize — prune unreachable ([71f4606](https://github.com/lockgraph/lockgraph/commit/71f4606464c72f78e7ea68521eea44b871ddde5d))
* feat(yarn-classic): enrich — manifest-driven workspace concretisation ([cfa0671](https://github.com/lockgraph/lockgraph/commit/cfa0671922046162ccde949c3d6bb62daf3883d1))
* feat(yarn-classic): mutator surface + emit diagnostics ([725553f](https://github.com/lockgraph/lockgraph/commit/725553f77c29d093a8e7daac59493ff02cf1b40e))
* feat(yarn-classic): parse + stringify ([ce27391](https://github.com/lockgraph/lockgraph/commit/ce273911063fdf00e6db4951f0cd729f3129ebd6))
* feat(yarn-berry-v4): adapter ([3133186](https://github.com/lockgraph/lockgraph/commit/31331865f6636fd4a11581a405e42c202a063bb4))
* feat(yarn-berry-v5): adapter ([2e8cb2b](https://github.com/lockgraph/lockgraph/commit/2e8cb2ba3599a52dd4d18fdb395fefdbb7dd5680))
* feat(yarn-berry-v6): adapter ([bfd26c8](https://github.com/lockgraph/lockgraph/commit/bfd26c89e579d4150d79dd1688f4112b865d5ce6))
* feat(yarn-berry-v8): adapter + family core extraction ([35fecb5](https://github.com/lockgraph/lockgraph/commit/35fecb53a3254904c07bded66f322e559c3b8fd5))
* feat(yarn-berry-v9): optimize, prune unreachable ([b5cf033](https://github.com/lockgraph/lockgraph/commit/b5cf033f2975661f34fe8d6d1ec0eed7e7a1e212))
* feat(yarn-berry-v9): enrich ([faa1125](https://github.com/lockgraph/lockgraph/commit/faa1125961d3dd08461dc6298fba31947b2d5bcf))
* feat(yarn-berry-v9): stringify + modify ([6ec9834](https://github.com/lockgraph/lockgraph/commit/6ec9834918653d4104cc7c7f0e66906030c17a3d))
* feat(yarn-berry): patch fingerprint extraction ([270c3fd](https://github.com/lockgraph/lockgraph/commit/270c3fd2213c7be1073d70d1fb5cf20672da68df))
* feat(graph): patch slot, LockfileError, sentinel coherence ([832199d](https://github.com/lockgraph/lockgraph/commit/832199dc94a56f6355ef326054e3426a9fd2391a))
* feat(idx): expose depth prop, add some snippets ([e4a23f6](https://github.com/lockgraph/lockgraph/commit/e4a23f68eb796bb2f8f92608c93afa4b25175434))
* feat: introduce `convert` shortcut ([b235a88](https://github.com/lockgraph/lockgraph/commit/b235a88b502a8cbdba5ad4dfa0a022287696fc08))
* feat: provide CLI ([410b2e3](https://github.com/lockgraph/lockgraph/commit/410b2e3feacca65bf9e2b0c451aacb30a23020d5))
* feat(yarn-berry): provide limited patch protocol handling ([6f9e294](https://github.com/lockgraph/lockgraph/commit/6f9e2944ad9ef1122138a6c2dd1c9471d803975f))
* feat: support `Buffer` type as `parse` input ([87151ad](https://github.com/lockgraph/lockgraph/commit/87151ad1494876610fa00ebb174d400fee324eeb))
* feat: export buildNmtree helper ([5a24331](https://github.com/lockgraph/lockgraph/commit/5a2433135b0b9f1194cfb937aac69de35f9f9cac))
* feat(npm-3): provide support for npm aliases ([080e271](https://github.com/lockgraph/lockgraph/commit/080e271e34766ff44dd01627134cfed8a11e3e66))
* feat(yarn-berry): provide support for deps aliases ([84f62de](https://github.com/lockgraph/lockgraph/commit/84f62de21db6f43ae68e6af708f9b9fb86447d46))
* feat: provide limited github protocol support ([626290f](https://github.com/lockgraph/lockgraph/commit/626290f4e7632c3cbebd38ff81f359722feced01))
* feat(yarn-berry): provide limited support for patches ([5f131de](https://github.com/lockgraph/lockgraph/commit/5f131de9cbb92898b979b3f9b37ff8d4836b74bd))
* feat: provide workspace protocol detection for yarn-berry parser ([d77320c](https://github.com/lockgraph/lockgraph/commit/d77320c213a768427feeaa7ff2f8a60026b16b83))
* feat(npm-3): provide limited support for monorepos ([dd9f2f9](https://github.com/lockgraph/lockgraph/commit/dd9f2f9405a3a44f4b9619d01522c973c89a0400))
* feat: add npm lockfile v3 parser ([735399a](https://github.com/lockgraph/lockgraph/commit/735399a769e7893700928f071e672d2591905c66))
* feat: introduce composed parse and format API ([6434b87](https://github.com/lockgraph/lockgraph/commit/6434b87561ca1c8ff200088854c9ee40add08f47))
* feat(yarn-5): support yarn meta 5 format ([9c4e722](https://github.com/lockgraph/lockgraph/commit/9c4e7227c4a89d4b21eebae7a947893f2f216a82))
