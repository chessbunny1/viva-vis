import RAPIER from '@dimforge/rapier3d-compat';

export class PhysicsEngine {
    constructor() {
        this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
        this.fps = 60;
        this.timeStep = 1 / this.fps;
        this.dynamicObjects = new Map();
        this.removalQueue = new Set();
        this.creationQueue = [];
    }

    addPlayerBody(player) {
        this.creationQueue.push({ type: 'player', player });
    }

    handlePickup(id) {
        const obj = this.dynamicObjects.get(id);
        if (!obj) {
            console.warn(`[DEBUG] Cannot pick up ${id}: Not found in dynamicObjects.`);
            return;
        }

        obj.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
        obj.body.setEnabled(false); 
        
        console.log(`[DEBUG] Shard ${id} picked up and physics disabled.`);
    }

    handleThrow(id, position, velocity, rotation, geometry) {
        this.creationQueue.push({ type: 'shard', id, position, velocity, rotation, geometry });
    }

    processCreationQueue() {
        this.creationQueue.forEach(item => {
            if (item.type === 'shard') {
                let vertices = null;
                if (Array.isArray(item.geometry)) {
                    vertices = item.geometry;
                } else if (item.geometry?.attributes?.position?.array) {
                    vertices = item.geometry.attributes.position.array;
                }

                console.log(`[DEBUG] Processing ${item.id}: Vertices count: ${vertices ? vertices.length : 'NULL'}`);

                const rbDesc = RAPIER.RigidBodyDesc.kinematicPositionBased()
                    .setTranslation(item.position.x, item.position.y, item.position.z)
                    .setRotation(item.rotation || { x: 0, y: 0, z: 0, w: 1 });

                const body = this.world.createRigidBody(rbDesc);
                
                let clDesc = (vertices && vertices.length >= 12) 
                    ? RAPIER.ColliderDesc.convexHull(new Float32Array(vertices))
                    : RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5);

                if (!clDesc || (vertices && vertices.length < 12)) {
                    console.warn(`[DEBUG] FALLBACK TRIGGERED: ${item.id} used a Cube! Vertices: ${vertices?.length}`);
                }

                clDesc.setRestitution(0.3).setFriction(0.5).setCollisionGroups(0x00020001);
                
                try {
                    this.world.createCollider(clDesc, body);
                } catch (e) {
                    console.error(`[DEBUG] WASM crashed on createCollider for ${item.id}`, e);
                    const fallback = RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5);
                    this.world.createCollider(fallback, body);
                }
                
                this.dynamicObjects.set(item.id, { body, type: 'shard' });
            } else if (item.type === 'player') {
                const rbDesc = RAPIER.RigidBodyDesc.dynamic()
                    .setTranslation(item.player.x, item.player.y, item.player.z);
                const body = this.world.createRigidBody(rbDesc);
                const clDesc = RAPIER.ColliderDesc.capsule(0.5, 0.2);
                this.world.createCollider(clDesc, body);
                item.player.body = body;
            }
        });
        this.creationQueue = [];
    }

    transitionToDynamic(data) {
    const obj = this.dynamicObjects.get(data.id);
    if (obj && obj.body) {
        obj.body.setTranslation(data.position, true);
        obj.body.setRotation(data.rotation, true);
        obj.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
        obj.body.setLinvel(data.velocity, true);
        obj.body.wakeUp();
    }
}

    step(players = {}) {
        this.processCreationQueue();
        this.world.step();

        const updates = {};
        this.removalQueue.clear();

        this.dynamicObjects.forEach((obj, id) => {
            if (obj.body && obj.body.isValid()) {
                const pos = obj.body.translation();
                if (pos.y < -75) {
                    this.removalQueue.add(id);
                    return;
                }
                const rot = obj.body.rotation();
                updates[id] = { x: pos.x, y: pos.y, z: pos.z, rx: rot.x, ry: rot.y, rz: rot.z, rw: rot.w };
            }
        });

        this.removalQueue.forEach(id => this.removeObject(id));

        Object.values(players).forEach(p => {
            if (p.isPlayer && p.y < -50) {
                p.x = 0; p.y = 20; p.z = 0;
                if (p.body) p.body.setNextKinematicTranslation({ x: 0, y: 20, z: 0 });
            }
        });

        return updates;
    }

    removeObject(id) {
        const obj = this.dynamicObjects.get(id);
        if (obj?.body) {
            this.world.removeRigidBody(obj.body);
            this.dynamicObjects.delete(id);
        }
    }
}
