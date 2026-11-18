# Experimental D character scene

Default off; only D + frosted + enabled built-in theme background can activate. A/B remain static. Ordinary, custom wallpaper and None never load the scene. Setting ownership remains in the appearance manager.

This uses copied, byte-identical prototype head/body RGBA layers, not Cubism or a mesh rig. No new generation, SDK, blink, pointer parallax or A/B layers. Existing character-free D day/night plates replace the integrated scene only after all four assets decode. Failure, stale completion or deactivation retains/restores the integrated static background. Reduced motion and hidden/unfocused windows stop oscillation; scene-clock updates use fresh device-local Date, minute checks and focus/visibility/page resume.

Local display schedule: dawn 05–08, day 08–17, dusk 17–20, night 20–05. These are fixed art-direction windows, not astronomical sunrise/sunset. Day/dawn/dusk share scenery; dawn/dusk light is a separate overlay. Theme UI palette still follows the existing system day/night preference. No user wallpaper settings are rewritten.

Layer origin/registration: prototypes/character-motion/README.md. The earlier isolated prototype used a 60% head registration correction and an 800×545 browser preview; those are historical prototype observations, not the full application acceptance record. The integrated, default-off D experiment has since been checked in cloud Linux Electron at 1180px and 800px: head/body registration and right-side visibility, activation with atomic static-scene replacement (no duplicate character), disabling back to the static scene, and preference retention after restart. A native recording captured 60 distinct frames over 9.139 seconds (encoded video 9.233 seconds). Evidence is in WORK/evidence/character-motion-integration-20261015/ and WORK/evidence/motion-scene-20261015/; the runtime integration was published as e2556b16aa4346ad0d033da715aa6749d20545c4.

These bounded checks do not certify all native time phases, reduced-motion/lifecycle combinations, platforms, zoom levels or physical audio quality. Clock transitions and lifecycle/reduced-motion behavior have unit coverage; Windows native remains unverified. A/B stay static. This is custom layered 2.5D, not Cubism, with no blink or true 3D rotation; prototype feet/grounding polish remains a separate quality concern. No SDK agreement or rigged-model delivery is implied.

Assets:
[
  {
    "path": "public/themes/d/motion/body-v1.png",
    "source": "prototypes/character-motion/assets/body.png",
    "sha256": "ee28fbf393bcea9468bd6c1e6b548a7cc1094674dab7231d5e89e1231091adb1"
  },
  {
    "path": "public/themes/d/motion/head-v1.png",
    "source": "prototypes/character-motion/assets/head.png",
    "sha256": "9972b7a7740b74ef6a01308158842914e70800ee3ef197a6ae552bb91a3b6556"
  }
]
