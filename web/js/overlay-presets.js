// "What are you making?" presets: one click sets the analysis context (what the AI is told it's watching), a chat
// placement that stays clear of that game's HUD, and a suggested crowd + look. app.js applies them (undoably).
//
// Placement values are fractions of the video frame (see DEFAULT_OVERLAY in skins.js): side, width, top/bottom
// edge of the panel, margin from the side, font_scale. They assume a standard 16:9 recording at the game's
// DEFAULT HUD layout and scale; they're approximate on purpose (HUD scale settings, ultrawide crops and streamer
// overlays move things), so the Look tab sliders stay the place to fine-tune.

export const CONTENT_PRESETS = [
  {
    id: "fortnite", name: "Fortnite", icon: "🪂",
    context: "Fortnite battle royale gameplay (third-person shooter with building)",
    // Minimap + storm timer + player count sit top-right (to ~28% down); build/inventory hotbar and materials are
    // bottom-right (from ~82%). Health/shield is bottom-left, squad list top-left, kill feed left-middle.
    // -> right edge, between the minimap and the hotbar.
    overlay: { side: "right", width: 0.23, top: 0.29, bottom: 0.80, margin: 0.012, font_scale: 1, opacity: 0.72 },
    style: "brainrot", skin: "purple",
  },
  {
    id: "minecraft", name: "Minecraft", icon: "⛏️",
    context: "Minecraft gameplay (first-person block building and survival)",
    // Hotbar, hearts, hunger and XP bar are bottom-centre (~78%+); the game's own chat is bottom-left; boss bars
    // top-centre. The right side is empty apart from the off-hand slot next to the hotbar.
    overlay: { side: "right", width: 0.24, top: 0.06, bottom: 0.72, margin: 0.012, font_scale: 1, opacity: 0.7 },
    style: "wholesome", skin: "arcade",
  },
  {
    id: "valorant", name: "Valorant", icon: "🎯",
    context: "Valorant gameplay (tactical first-person shooter, 5v5 rounds)",
    // Minimap top-left, round timer/score top-centre, kill feed top-right (to ~30%), abilities bottom-centre,
    // health bottom-left, ammo bottom-right (from ~84%). -> right edge under the kill feed.
    overlay: { side: "right", width: 0.22, top: 0.32, bottom: 0.80, margin: 0.012, font_scale: 0.95, opacity: 0.7 },
    style: "cynical", skin: "replay",
  },
  {
    id: "cs2", name: "Counter-Strike 2", icon: "💣",
    context: "Counter-Strike 2 gameplay (tactical first-person shooter, bomb defusal rounds)",
    // Radar + money top-left, team scores top-centre, kill feed top-right (to ~28%), HP/armor bottom-left,
    // ammo bottom-right (from ~86%). -> right edge under the kill feed.
    overlay: { side: "right", width: 0.22, top: 0.30, bottom: 0.82, margin: 0.012, font_scale: 0.95, opacity: 0.72 },
    style: "cynical", skin: "terminal",
  },
  {
    id: "apex", name: "Apex Legends", icon: "🛰️",
    context: "Apex Legends gameplay (battle royale hero shooter, squads)",
    // Minimap + ring timer top-left, kill feed / squads left top-right (to ~26%), squad health bottom-left,
    // weapons/ammo/ultimate bottom-right (from ~78%). -> right edge in the middle band.
    overlay: { side: "right", width: 0.22, top: 0.28, bottom: 0.74, margin: 0.012, font_scale: 0.95, opacity: 0.72 },
    style: "dynamic", skin: "replay",
  },
  {
    id: "rocketleague", name: "Rocket League", icon: "🚗",
    context: "Rocket League gameplay (car soccer)",
    // Scoreboard + clock top-centre, boost meter bottom-right, the ball and cars mostly in the middle.
    // The left edge is free from just under the top to near the bottom.
    overlay: { side: "left", width: 0.22, top: 0.16, bottom: 0.82, margin: 0.012, font_scale: 1, opacity: 0.7 },
    style: "sportscaster", skin: "purple",
  },
  {
    id: "lol", name: "League of Legends", icon: "🏰",
    context: "League of Legends gameplay (top-down MOBA, 5v5)",
    // Scoreboard/KDA top-right (to ~8%), minimap bottom-right (from ~70%), abilities/items bottom-centre, game chat
    // bottom-left, objective timers top-centre. -> right edge between the scoreboard and the minimap.
    overlay: { side: "right", width: 0.21, top: 0.11, bottom: 0.66, margin: 0.01, font_scale: 0.9, opacity: 0.75 },
    style: "cynical", skin: "replay",
  },
  {
    id: "gtarp", name: "GTA RP", icon: "🚓",
    context: "GTA V roleplay server gameplay (open-world city, characters talking)",
    // Minimap bottom-left, money/weapon top-right (to ~16%), FiveM chat usually top-left, server HUD bits
    // bottom-centre/right (from ~84%). -> right edge from under the money to above the bottom HUD.
    overlay: { side: "right", width: 0.23, top: 0.20, bottom: 0.80, margin: 0.012, font_scale: 1, opacity: 0.72 },
    style: "dynamic", skin: "bubbles",
  },
  {
    id: "chatting", name: "Just Chatting", icon: "💬",
    context: "Just Chatting stream (streamer talking to camera)",
    // No game HUD: a tall panel down the right edge like a stream layout, face cam stays centre/left.
    overlay: { side: "right", width: 0.25, top: 0.04, bottom: 0.96, margin: 0.015, font_scale: 1.05, opacity: 0.78 },
    style: "dynamic", skin: "purple",
  },
  {
    id: "irl", name: "IRL", icon: "📷",
    context: "IRL stream (handheld camera, walking around outside talking)",
    // Handheld footage keeps the subject centred: a see-through lower-left block leaves the middle clear.
    overlay: { side: "left", width: 0.28, top: 0.44, bottom: 0.94, margin: 0.015, font_scale: 1, opacity: 0.5 },
    style: "wholesome", skin: "floating",
  },
  {
    id: "reaction", name: "Podcast / Reaction", icon: "🎙️",
    context: "Podcast or reaction video (people talking and reacting to clips)",
    // Reaction cams usually sit in a lower corner and the clip fills the middle: a narrow full-height strip on
    // the right edge covers the least of both.
    overlay: { side: "right", width: 0.22, top: 0.05, bottom: 0.95, margin: 0.012, font_scale: 1, opacity: 0.78 },
    style: "dynamic", skin: "bubbles",
  },
  {
    id: "shorts", name: "Vertical / Shorts", icon: "📱",
    context: "vertical short-form gameplay clip",
    // 9:16: wide panel in the lower middle, clear of the title/caption zone at the top and the platform's
    // like/comment buttons (right edge) and description (bottom ~20%).
    overlay: { side: "left", width: 0.74, top: 0.50, bottom: 0.76, margin: 0.04, font_scale: 0.62, opacity: 0.66 },
    style: "brainrot", skin: "bubbles", portrait: true,
  },
];

// Placement-only buttons in the Look tab (kept for the "Presets" row there).
export const OVERLAY_PRESETS = [
  ...CONTENT_PRESETS.filter((p) => ["fortnite", "chatting", "shorts"].includes(p.id))
    .map((p) => ({ id: p.id, name: p.name, hint: p.context, o: p.overlay })),
  { id: "left", name: "Left side", hint: "For games with the HUD on the right (minimap top-left: lower the top edge)",
    o: { side: "left", width: 0.23, top: 0.30, bottom: 0.82, margin: 0.012, font_scale: 1, opacity: 0.72 } },
];
