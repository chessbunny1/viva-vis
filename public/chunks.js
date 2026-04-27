import * as THREE from '/depend/three.js';
import * as RAPIER from "rapier";

export class ChunkManager {
    constructor(scene, world, camera, head, raycaster) {
        this.scene = scene;
        this.world = world;
        this.camera = camera;
        this.head = head;
        this.raycaster = raycaster;

        this.heldObject = null;
        this.pendingPickUp = null;
        this.thrownChunks = [];
        
        this.holdDistance = 2.5;
        this.throwVelocity = 40; 
        this.lerpFactor = 0.2;
    }

    onSecondary(shardMeshes, networkedShards) {
        if (this.heldObject) {
            this.heldObject = null;
            return;
        }

        const intersects = this.getRayHit(shardMeshes);

        if (intersects.length > 0) {
            const hitMesh = intersects[0].object;
            const id = hitMesh.name; 
            const shardEntry = networkedShards[id];
            if (shardEntry) {
                this._executePickUp(shardEntry);
            }
        }
    }

    onPrimary() {
        if (this.heldObject) {
            return this.throwObject();
        }
        return null;
    }

    getRayHit(target) {
        this.raycaster.setFromCamera({x: 0, y: 0}, this.camera);
        return this.raycaster.intersectObjects(target, true);
    }

    _executePickUp(shard) {
        if (!shard || !shard.body) return;

        if (shard.body.handle === undefined || shard.body.handle === -1) {
            console.warn("Attempted to pick up a body that no longer exists.");
            return;
        }
        
        try {
            const pos = shard.body.translation();
            const rot = shard.body.rotation();

            this.world.removeRigidBody(shard.body);

            const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased()
                .setTranslation(pos.x, pos.y, pos.z)
                .setRotation(rot);
            
            shard.body = this.world.createRigidBody(bodyDesc);

            const vertices = shard.mesh.geometry.attributes.position.array;
            const colliderDesc = RAPIER.ColliderDesc.convexHull(new Float32Array(vertices));
            
            if (colliderDesc) {
                colliderDesc.setCollisionGroups(0x00020001);
                this.world.createCollider(colliderDesc, shard.body);
            }

            this.heldObject = shard;
            this.heldObject.isHeld = true;
            this.heldObject.isHeldByMe = true;
            
            if (window.socket) {
                window.socket.emit('shardPickup', shard.mesh.name);
            }

        } catch (err) {
            console.error("Pick up failed:", err);
        }
    }

    throwObject() {
        if (!this.heldObject) return null;

        const released = this.heldObject;
        const shardId = released.mesh.name;
        const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
        
        if (window.socket) {
            window.socket.emit('throwShard', {
                id: shardId,
                velocity: { 
                    x: forward.x * this.throwVelocity, 
                    y: forward.y * this.throwVelocity, 
                    z: forward.z * this.throwVelocity 
                },
                position: {
                    x: released.mesh.position.x,
                    y: released.mesh.position.y,
                    z: released.mesh.position.z
                },
                rotation: {
                    x: released.mesh.quaternion.x,
                    y: released.mesh.quaternion.y,
                    z: released.mesh.quaternion.z,
                    w: released.mesh.quaternion.w
                }
            });
        }
        released.isHeld = false;
        released.isHeldByMe = false;
        this.heldObject = null;
        return released;
    }

    update() {
        if (this.heldObject && this.heldObject.isHeld) {
            const forwardOffset = new THREE.Vector3(0, 0, -this.holdDistance).applyQuaternion(this.head.quaternion);
            const targetPos = new THREE.Vector3().copy(this.head.position).add(forwardOffset);
            
            this.heldObject.mesh.position.copy(targetPos);
            this.heldObject.mesh.quaternion.copy(this.head.quaternion);

            if (this.heldObject.body) {
                this.heldObject.body.setNextKinematicTranslation({ x: targetPos.x, y: targetPos.y, z: targetPos.z });
                this.heldObject.body.setNextKinematicRotation(this.head.quaternion);
            }
        }
    }

    updateShardPosition(id, data) {
        for (let chunk of this.thrownChunks) {
            if (chunk.mesh.name === id) {
                chunk.mesh.position.set(data.x, data.y, data.z);
                const rx = data.rx ?? data.rotationX;
                const ry = data.ry ?? data.rotationY;
                const rz = data.rz ?? data.rotationZ;
                const rw = data.rw ?? data.rotationW;
                chunk.mesh.quaternion.set(rx, ry, rz, rw);
                break;
            }
        }
    }

    removeShard(id) {
        for (let i = this.thrownChunks.length - 1; i >= 0; i--) {
            if (this.thrownChunks[i].mesh.name === id) {
                this.scene.remove(this.thrownChunks[i].mesh);
                if (this.thrownChunks[i].body) {
                    this.world.removeRigidBody(this.thrownChunks[i].body);
                }
                this.thrownChunks.splice(i, 1);
                break;
            }
        }
    }
}