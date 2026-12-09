# dist のファイル名とハッシュ一覧

本ファイルは、ビルド成果物の実物をコピーせず、ファイル名・大きさ・SHA-256だけを記録する。

| パス | 大きさ（バイト） | SHA-256 |
|---|---:|---|
| client/dist/assets/index-e1g1z6gr.js | 283828 | 3f49dc22659e3a629e37ef02c17185e46ec72fd021e05aea1cea29fba797eded |
| client/dist/assets/index-t3rs1qaa.css | 28086 | 7d33e93006cb1504ab7d5804c706a19520e12c403ce9dde93a99de2a757f245d |
| client/dist/index.html | 689 | cc1caec1146df6c660e62d1569cd50e952d0794c295194cf77dfb8290c61248f |
| .space-build/assets/index-e1g1z6gr.js | 283828 | 3f49dc22659e3a629e37ef02c17185e46ec72fd021e05aea1cea29fba797eded |
| .space-build/assets/index-t3rs1qaa.css | 28086 | 7d33e93006cb1504ab7d5804c706a19520e12c403ce9dde93a99de2a757f245d |
| .space-build/index.html | 689 | cc1caec1146df6c660e62d1569cd50e952d0794c295194cf77dfb8290c61248f |
| .space-build/manifest.json | 210 | 50eec0a31174f371a57186618c0708aff8a41dbf469dedeeeedc762ef697e5a6 |
| server/dist/actions.js | 229790 | 0d889c1bcab6cde223ba7287f31992710ed6e777983131f8abeb178384967da5 |
| server/dist/actions.meta.json | 34281 | d33bcbfeb9b6d30f8f900978075364340d60d766f8b01bb9e55dfc9971b1204e |

注記: client/dist と .space-build の assets（index-e1g1z6gr.js / index-t3rs1qaa.css）と index.html はハッシュが一致する。server/dist/actions.js はサーバー側の束ねた成果物で、実物はコピーしていない。
