import * as THREE from '/depend/three.js';

export function syncPhysicsToMeshes(dynamicObjects, world, scene, heldHandle) {
    if (dynamicObjects.length === 0) return;

    for (let i = dynamicObjects.length - 1; i >= 0; i--) {
        const obj = dynamicObjects[i];

        if (!obj || !obj.body || !obj.body.isValid()) {
            dynamicObjects.splice(i, 1);
            continue;
        }

        if (heldHandle !== undefined && obj.body.handle === heldHandle) {
            continue;
        }

        try {
            const pos = obj.body.translation();

            if (pos.y < -50) {
                world.removeRigidBody(obj.body);
                scene.remove(obj.mesh);
                dynamicObjects.splice(i, 1);
                continue;
            }

            if (obj.body.bodyType() === 0) {
                const rot = obj.body.rotation();
                obj.mesh.position.set(pos.x, pos.y, pos.z);
                obj.mesh.quaternion.set(rot.x, rot.y, rot.z, rot.w);
            }
        } catch (e) {
            dynamicObjects.splice(i, 1);
        }
    }
}

export function interpolateNetworkedEntities(entities, alpha) {
    Object.values(entities).forEach(entity => {
        if (entity.body) return;
        entity.currentPosition.lerp(entity.targetPosition, alpha);
        entity.mesh.position.copy(entity.currentPosition);
        
        if (entity.targetQuaternion && entity.currentQuaternion) {
            entity.currentQuaternion.slerp(entity.targetQuaternion, alpha);
            entity.mesh.quaternion.copy(entity.currentQuaternion);
        }
    });
}