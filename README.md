# magnetic-field-viewer

磁場の形を、スマートフォンのブラウザーで回して・止めて・条件を変えて確かめるための公開ビューアーです。

**公開ページ:** https://rabbit500-ne.github.io/magnetic-field-viewer/

研究用の計算エンジン（非公開リポジトリ）とは切り離した、静的なWebアプリです。サーバーもビルド手順も不要で、GitHub Pages の無料枠からそのまま配信します。

## いまできること（Phase 1）

- 3つのコイルによる3相の回転磁場を3D表示（磁力線、断面の矢印、中心の合成磁場、電流の向き、XYZ軸）
- iPhone Safari：1本指で回転、2本指で拡大・縮小と平行移動、上・正面・横の視点、全画面
- 再生・一時停止・±5°のコマ送り・速さの切り替え・位相スライダー（0〜359°）
- 各コイルの電流の波形と3D表示の同期、正回転・逆回転・単相の切り替え
- 矢印を磁場 B と誘導電場 E で切り替え、色の目盛りを固定・自動で切り替え、断面の向きの切り替え
- 日本語の解説（数式は折りたたみ）とモデルの適用範囲

## 構成

```
index.html            画面（解説文を含む）
css/app.css           スタイル（縦長のスマートフォン優先）
js/main.js            3D表示と操作
js/physics/           ブラウザー側の軽量計算（DOMに依存しない）
  loop.js             円形電流の厳密な磁場とベクトルポテンシャル（完全楕円積分）
  coils.js            交流コイル系：電流、B、誘導電場 E = −∂A/∂t
  presets.js          公開用デモ配置
  fieldlines.js       磁力線の追跡（RK4）
js/workers/           磁力線を裏で計算する Web Worker
js/render/, js/ui/    色の目盛り、波形の描画
vendor/three/         three.js 0.187.0（MITライセンス、同梱）
tests/                物理計算のテスト（Node.js）と、研究用 Python エンジンとの照合用フィクスチャ
docs/                 ロードマップ、設計、公開範囲
```

## テスト

```sh
npm i --no-save jsdom   # 画面全体の起動テスト用（無ければそのテストだけ飛ばします）
node --test tests/*.test.mjs
```

`tests/dom-smoke.test.mjs` は、GPU を使わない描画の代役を入れてページ全体を起動し、再生・位相・切り替え・視点・全画面の操作でエラーが出ないことを確かめます。実際の3D描画の見た目は、実機のブラウザーで確認します。

研究用 Python エンジンが出力した参照値（`tests/fixtures/python-engine.json`、一般的なデモ配置のみ）と、ブラウザー側の計算を照合します。

## ローカルで開く

ES モジュールを使うので、ファイルを直接開くのではなく簡易サーバーで開きます。

```sh
python3 -m http.server 8000   # http://localhost:8000/
```

## 文書

- [ロードマップ](docs/roadmap.md)
- [設計](docs/architecture.md)
- [物理モデルと適用範囲](docs/physics-model.md)
- [公開範囲のルール](docs/publishing.md)

研究用の非公開データは含みません。表示している値はすべて、一般的な物理モデルからブラウザーの中でその場で計算したものです。
