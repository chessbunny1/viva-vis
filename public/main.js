import * as RAPIER from "rapier";
import * as CSG from "bvhcsg";
import * as THREE from 'three';

import * as UI from './ui.js';
//import * as Factories from '/factories.js';
import { ChunkManager } from './chunks.js';
import { Player } from './player.js';

import { 
    initMultiplayer, 
    socket, 
    otherPlayers, 
    networkedShards, 
    mapInitialized, 
    sendPlayerUpdate,
    sendHeldShardUpdate,
    addOtherPlayer,
    updateOtherPlayer,
    addNetworkedShard,
    updateNetworkedShard,
    physicsQueue,
    applyPendingShardUpdates

} from './network_manager.js';

import {
    syncPhysicsToMeshes, 
    interpolateNetworkedEntities 
} from './client_physics.js';

let showDebug = false;
const worldGravity = -9.8;

let paused = true;
let firstPerson = true;
let pointerLocked = false;
let lastFps = 0;
let frameCount = 0;
let lastFrameTime = performance.now();
let lastFpsTime = performance.now();

const keys = {};
const dynamicObjects = [];

await RAPIER.init();
const world = new RAPIER.World(new RAPIER.Vector3(0, worldGravity, 0));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x555555);

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 1000);
const renderer = new THREE.WebGLRenderer({ antialias: true });
window.renderer = renderer;
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

renderer.domElement.tabIndex = 0;
renderer.domElement.style.outline = 'none';
renderer.domElement.addEventListener('click', () => renderer.domElement.focus());

const light = new THREE.DirectionalLight(0xffffff, 0.9);
light.position.set(0, 10, 0);
scene.add(light);
scene.add(new THREE.AmbientLight(0xffffff, 0.9));

const player = new Player(scene, world, { x: 0, y: 5, z: 0, gravity: -1});
const raycaster = new THREE.Raycaster();
const chunkManager = new ChunkManager(scene, world, camera, player.head, raycaster);

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        initMultiplayer(scene, world, chunkManager, addOtherPlayer, updateOtherPlayer, addNetworkedShard, updateNetworkedShard);
    });
} else {
    initMultiplayer(scene, world, chunkManager, addOtherPlayer, updateOtherPlayer, addNetworkedShard, updateNetworkedShard);
}

UI.initUI({
    onPlay: () => {
        paused = false;
        UI.toggleMenu(false);
        renderer.domElement.focus();
        renderer.domElement.requestPointerLock();
    },
    onToggleDebug: () => {
        showDebug = !showDebug;
        return showDebug;
    },
    onToggleCamera: () => { 
        firstPerson = !firstPerson; 
        return firstPerson; 
    },
    onRespawn: () => {
        respawn();
    },
    onSetFOV: (val) => { camera.fov = val; camera.updateProjectionMatrix(); },
    onSetSens: (val) => { player.sensitivity = val; },
    onSetBrightness: (val) => { light.intensity = val; }
});

window.addEventListener("keydown", e => { keys[e.key === " " ? "space" : e.key.toLowerCase()] = true; });
window.addEventListener("keyup", e => { keys[e.key === " " ? "space" : e.key.toLowerCase()] = false; });
window.addEventListener("mousedown", e => {
    if (paused || !pointerLocked) return;
    if (e.button === 0) {
        const thrown = chunkManager.onPrimary();
        if (thrown) dynamicObjects.push(thrown);
    }
    if (e.button === 2) {
        const shardMeshes = Object.values(networkedShards).map(s => s.mesh);
        chunkManager.onSecondary(shardMeshes, networkedShards);
    }
});
window.addEventListener("mouseup", e => {
    if (e.button === 2) {
        chunkManager.pendingPickUp = null;
    }
});
document.addEventListener("mousemove", e => {
    if (!pointerLocked || paused) return;
    player.handleMouseMove(e.movementX, e.movementY);
});
document.addEventListener("pointerlockchange", () => {
    pointerLocked = document.pointerLockElement === renderer.domElement;
    if (!pointerLocked && !paused) { paused = true; UI.toggleMenu(true); }
});

const material = new THREE.LineBasicMaterial({ 
    color: 0xffffff, 
    vertexColors: true,
    depthTest: true,
    transparent: true
});
const geometry = new THREE.BufferGeometry();
const lines = new THREE.LineSegments(geometry, material);
lines.renderOrder = 999;
scene.add(lines);

function respawn() {
    const bounds = {
        x: { min: -12+0.33, max: 12-0.33, step: 3.33 },
        z: { min: -12+0.33, max: 12-0.33, step: 3.33 }
    };

    let targetPos = null;

    const positions = [];
    for (let x = bounds.x.min; x <= bounds.x.max; x += bounds.x.step) {
        for (let z = bounds.z.min; z <= bounds.z.max; z += bounds.z.step) {
            positions.push({ x, z });
        }
    }

    positions.sort(() => Math.random() - 0.5);

    const shardMeshes = Object.values(networkedShards)
        .map(s => s.mesh)
        .filter(m => m instanceof THREE.Object3D);

    for (const pos of positions) {
        const rayOrigin = new THREE.Vector3(pos.x, 50, pos.z);
        const rayDir = new THREE.Vector3(0, -1, 0);

        raycaster.set(rayOrigin, rayDir);
        const hits = raycaster.intersectObjects(shardMeshes, true);
        const hit = hits.length > 0 ? hits[0] : null;

        if (hit) {
            const point = hit.point;

            drawDebugLine(rayOrigin, point, 0x00ff00);
            
            if (point.y >= -6 && point.y <= 1) {
                targetPos = { x: point.x, y: point.y + 2, z: point.z };
                break;
            }
        } else {
            drawDebugLine(rayOrigin, { x: pos.x, y: -6, z: pos.z }, 0xff0000);
        }
    }

    const finalPos = targetPos || { x: 0, y: 5, z: 0 };
    if (!targetPos) {world.sendCommand("reset")}
    
    player.body.setTranslation(finalPos, true);
    player.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    player.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    
    if (typeof player.verticalVelocity !== 'undefined') {
        player.verticalVelocity = 0;
    }
}

function drawDebugLine(start, end, color) {
    const startVec = new THREE.Vector3(start.x, start.y, start.z);
    const endVec = new THREE.Vector3(end.x, end.y, end.z);
    const distance = startVec.distanceTo(endVec);

    const geometry = new THREE.CylinderGeometry(0.55, 0.55, distance, 8, 1, true);
    const material = new THREE.MeshBasicMaterial({ 
        color: color, 
        transparent: true, 
        opacity: 0.5 
    });
    
    const cylinder = new THREE.Mesh(geometry, material);

    cylinder.position.copy(startVec).add(endVec).multiplyScalar(0.5);
    cylinder.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3().subVectors(endVec, startVec).normalize()
    );

    scene.add(cylinder);

    const startTime = performance.now();
    const duration = 3500;

    function fade() {
        const elapsed = performance.now() - startTime;
        const alpha = 1 - (elapsed / duration);

        if (alpha <= 0) {
            scene.remove(cylinder);
            geometry.dispose();
            material.dispose();
        } else {
            material.opacity = alpha * 0.5;
            requestAnimationFrame(fade);
        }
    }

    fade();
}

function animate() {
    const now = performance.now();
    const deltaTime = Math.min((now - lastFrameTime) / 1000, 0.1); 
    lastFrameTime = now;

    if (physicsQueue && physicsQueue.bodiesToRemove) {
        physicsQueue.bodiesToRemove.forEach(body => {
            if (body && world.bodies.contains(body.handle)) {
                world.removeRigidBody(body);
            }
        });
        physicsQueue.bodiesToRemove.clear();
    }

    if (mapInitialized) {
        applyPendingShardUpdates(networkedShards,world);
    }

    if (!paused) {
        player.updateInput(keys, deltaTime);

        if (chunkManager.heldObject) {
            if (frameCount % 2 === 0) { 
                sendHeldShardUpdate(socket, chunkManager.heldObject);
            }
        }
        
        if (frameCount % 6 === 0) {
            sendPlayerUpdate(socket, player);
        }
    }

    if (showDebug) {
        const { vertices, colors } = world.debugRender();
        lines.geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
        lines.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        lines.visible = true;
    } else {
        lines.visible = false;
    }

    chunkManager.update();
    
    if (mapInitialized) {
        player.updatePhysics(deltaTime, camera, firstPerson);
        if (player.body.translation().y < -15) {
            respawn();
        }
    }
    
    world.step();
    
    Object.values(networkedShards).forEach(shard => {
        if (shard.body && shard.mesh && world.bodies.contains(shard.body.handle)) {
            const pos = shard.body.translation();
            const rot = shard.body.rotation();
            shard.mesh.position.set(pos.x, pos.y, pos.z);
            shard.mesh.quaternion.set(rot.x, rot.y, rot.z, rot.w);
        }
    });
    syncPhysicsToMeshes(dynamicObjects, world, scene, chunkManager.heldObject?.body?.handle);

    interpolateNetworkedEntities(otherPlayers, 0.2);
    interpolateNetworkedEntities(networkedShards, 0.25);

    frameCount++;
    if (now - lastFpsTime >= 1000) { 
        lastFps = frameCount; 
        frameCount = 0; 
        lastFpsTime = now; 
    }

    UI.updateDebugHud(lastFps, player.body.translation(), Object.keys(otherPlayers).length + 1);
    
    renderer.render(scene, camera);
    requestAnimationFrame(animate);
}

animate();

window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});