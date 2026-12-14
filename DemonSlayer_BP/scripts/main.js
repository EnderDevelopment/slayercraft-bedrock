import { world, system, EntityDamageCause, ItemStack } from "@minecraft/server";

const BREATHING_COOLDOWN_TICKS = 200; // 10 seconds
const BREATHING_DURATION_TICKS = 100; // 5 seconds
const WISTERIA_RADIUS = 6;

const cooldowns = new Map();

function onCooldown(player) {
  const until = cooldowns.get(player.id) ?? 0;
  return system.currentTick < until;
}

function setCooldown(player) {
  cooldowns.set(player.id, system.currentTick + BREATHING_COOLDOWN_TICKS);
}

function findNichirinBlade(player) {
  const inv = player.getComponent("inventory");
  if (!inv) return null;
  const container = inv.container;
  for (let i = 0; i < container.size; i++) {
    const item = container.getItem(i);
    if (item && item.typeId.startsWith("nichirin:") && item.typeId.endsWith("_blade")) return item;
  }
  return null;
}

function applyBuffs(player, breathing) {
  player.runCommand(`effect @s strength ${Math.floor(BREATHING_DURATION_TICKS / 20)} 1 true`);
  player.runCommand(`effect @s speed ${Math.floor(BREATHING_DURATION_TICKS / 20)} 1 true`);
  if (breathing === "flame") {
    player.runCommand(`effect @s fire_resistance ${Math.floor(BREATHING_DURATION_TICKS / 20)} 0 true`);
  }
  player.addTag(`breathing:${breathing}`);
  system.runTimeout(() => player.removeTag(`breathing:${breathing}`), BREATHING_DURATION_TICKS);
}

function breathingStyleOf(item) {
  const map = {
    "nichirin:water_breathing_blade": "water",
    "nichirin:flame_breathing_blade": "flame",
    "nichirin:thunder_breathing_blade": "thunder",
    "nichirin:beast_breathing_blade": "beast"
  };
  return map[item?.typeId] ?? null;
}

// Slash attack: extra damage and effects against demons when holding a Nichirin blade
world.afterEvents.entityHurt.subscribe((event) => {
  const source = event.damageSource?.damagingEntity;
  if (!source || source.typeId !== "minecraft:player") return;
  if (!event.hurtEntity?.typeId.startsWith("nichirin:")) return;
  const blade = findNichirinBlade(source);
  if (!blade) return;
  const style = breathingStyleOf(blade);
  if (!style) return;
  system.run(() => {
    try {
      const isDemon = event.hurtEntity.matches({ families: ["demon"] });
      if (isDemon) {
        event.hurtEntity.runCommand(`damage @s 4 none none`);
        if (style === "flame") {
          event.hurtEntity.setOnFire(5, true);
        } else if (style === "thunder") {
          source.runCommand(`effect @s speed 3 1 true`);
        } else if (style === "water") {
          event.hurtEntity.runCommand(`effect @s slowness 3 1 true`);
        }
      }
    } catch (e) { /* entity may already be removed */ }
  });
});

// Activate breathing style: sneak + right-click while holding a Nichirin blade
world.beforeEvents.itemUse.subscribe((event) => {
  const player = event.source;
  const style = breathingStyleOf(event.itemStack);
  if (!style) return;
  event.cancel = true;
  system.run(() => {
    if (onCooldown(player)) {
      player.onScreenDisplay.setActionBar("Breathing technique recharging...");
      return;
    }
    if (player.isSneaking) {
      setCooldown(player);
      applyBuffs(player, style);
      const names = {
        water: "Water Breathing: Tenth Form - Constant Flux!",
        flame: "Flame Breathing: Ninth Form - Rengoku!",
        thunder: "Thunder Breathing: First Form - Thunderclap and Flash!",
        beast: "Beast Breathing: Eighth Form - Explosive Rush!"
      };
      player.onScreenDisplay.setTitle(names[style]);
      player.dimension.spawnParticle("minecraft:critical_hit_emitter", player.location);
      player.playSound("mob.enderdragon.growl", { volume: 0.6 });
    }
  });
});

// Wisteria poison: demons standing near wisteria flowers take damage
system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    const nearbyDemons = player.dimension.getEntities({
      location: player.location,
      maxDistance: WISTERIA_RADIUS,
      families: ["demon"]
    });
    for (const demon of nearbyDemons) {
      const blocksAround = player.dimension.getBlocks(
        { location: demon.location, minDistance: 0, maxDistance: 2 },
        { includeTypes: ["minecraft:wisteria_flowering"] },
        false,
        4
      );
      let touchedWisteria = false;
      for (const volume of blocksAround) touchedWisteria = true;
      if (touchedWisteria) {
        demon.runCommand(`damage @s 2 magic`);
        demon.dimension.spawnParticle("minecraft:poof", demon.location);
      }
    }
  }
}, 40);

// Sunlight: demons exposed to direct daylight burn
system.runInterval(() => {
  const timeOfDay = world.getTimeOfDay();
  const isDay = timeOfDay < 12000;
  if (!isDay) return;
  for (const demon of world.getEntities({ families: ["demon"] })) {
    const dim = demon.dimension;
    if (dim.id !== "minecraft:overworld") continue;
    if (!demon.isInWater && demon.location.y >= dim.heightRange.min + dim.heightRange.max / 2 - 40) {
      const blockAbove = dim.getBlockFromRay(demon.location, { x: 0, y: 1, z: 0 }, { maxDistance: 64 });
      if (!blockAbove || !blockAbove.block) {
        demon.runCommand(`damage @s 3 fire`);
        demon.dimension.spawnParticle("minecraft:basic_flame_particle", demon.location);
      }
    }
  }
}, 60);

// Kasugai crow: gives a new slayer starter message when the world starts
world.afterEvents.playerSpawn.subscribe((event) => {
  if (!event.initialSpawn) return;
  const player = event.player;
  system.runTimeout(() => {
    player.onScreenDisplay.setActionBar("A crow caws: Find a demon before dawn...!");
    player.playSound("mob.parrot.idle", { volume: 1 });
  }, 100);
});

// Slayer NPC protection: slayers never attack other slayers
world.beforeEvents.entityHurt.subscribe((event) => {
  const victim = event.hurtEntity;
  const attacker = event.damageSource?.damagingEntity;
  if (victim?.typeId.startsWith("nichirin:") && attacker?.typeId.startsWith("nichirin:")) {
    try {
      if (victim.matches({ families: ["slayer"] }) && attacker.matches({ families: ["slayer"] })) {
        event.cancel = true;
      }
    } catch (e) { /* ignore */ }
  }
});

console.warn("[Demon Slayer] Nichirin Chronicles loaded");
