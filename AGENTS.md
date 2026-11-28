## Art direction
- Style line: delicate Japanese watercolor storybook, translucent pigment washes on cold-pressed paper, soft ink edges and petal highlights.
- Palette: #F5F4FF foam, #CBEFFF water, #94CBEF splash, #C5B5ED wisteria, #9788BE shadow.
- Fixed overhead camera, layered sprite figures, lily ponds with dawn, rainfall, and moonlight.
- Type: Shippori Mincho for display, Zen Maru Gothic for controls.
- Sound: celesta, harp and soft water percussion.

## Asset plan
- Use the approved concept as key art and thumbnail.
- Generate a clean overhead pond plate and transparent character sprites from that reference. Tint the plate for the two later stages. Draw transient water and bubble effects in Canvas.
- Generate a soft instrumental pond theme and bubble impact. Synthesize the remaining responsive cues in Web Audio.

## Feedback pass
- Use a generated close water footstep with small pitch variations. Keep the pond theme and shape boss and clear fanfares with synthesized celesta and harp voices.
- Steps follow distance travelled. Defeats bloom from the point of contact with a score label. Boss defeat holds the sprites briefly while petals and ripples continue, then the clear music and result appear. Scene changes use a short watercolor dissolve. Only local damage shakes the camera.

## 回帰テスト
- 開始、再接続、編成、再戦を変更するときは tests/README.md の開始契約と再現ケースを確認する。
- サーバーシミュレーション、ローカルのSDK付きブラウザー、Palcade実プレビューで観測した範囲を報告に記録する。

## ファイル配置
- ルート直下は Palcade の入口 `index.html`、マルチプレイの `server.js`、ロビー用の `thumbnail.webp`、共有指示の `AGENTS.md`、ルート配置が必要な設定ファイルに限る。
- ブラウザー用の JavaScript と CSS は `src/`、素材は `assets/`、制作資料は `docs/`、回帰テストは `tests/`、開発用スクリプトは `tools/` に置く。
- ファイルを移動するときは HTML・CSS・モジュール・資料からの参照を更新し、ルートの `index.html` から起動して確認する。
