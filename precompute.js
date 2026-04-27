import fs from 'fs';
import path from 'path';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import * as CSG from './node_modules/three-bvh-csg/build/index.module.js';
import { shatterObject } from './factories.js';

async function precompute() {
    await RAPIER.init();
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });

    const params = {
        w: 24,
        h: 6,
        d: 24,
        x: 0,
        y: -3,
        z: 0,
        divisions: 6
    };

    const geometry = new THREE.BoxGeometry(params.w, params.h, params.d);
    const material = new THREE.MeshStandardMaterial();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(params.x, params.y, params.z);

    try {
        const shards = await shatterObject({
            mesh: mesh,
            world: world,
            scene: null,
            CSG: CSG,
            divisions: params.divisions,
            type: "fixed",
            showHitboxes: false
        });

        const serialized = shards.map(shard => {
            const geom = shard.mesh.geometry;
            geom.scale(1, 1, 1);
            const data = {
                position: Array.from(geom.attributes.position.array),
                normal: geom.attributes.normal ? Array.from(geom.attributes.normal.array) : null,
                uv: geom.attributes.uv ? Array.from(geom.attributes.uv.array) : null,
                index: geom.index ? Array.from(geom.index.array) : null,
                meshPosition: shard.mesh?.position
                ? shard.mesh.position.toArray()
                : [0, 0, 0]
            };
            if (geom.attributes.position.count === 0) console.warn("Empty shard detected!")
            geom.dispose();
            //shard.mesh.material.dispose();
            return data;
        });

        geometry.dispose();
        material.dispose();

        const cacheKey = `shattered_${params.w}_${params.h}_${params.d}_${params.divisions}`;
        const fileName = `${cacheKey}.json`;
        const filePath = path.join(process.cwd(), 'cache', fileName);

        console.log(`Attempting to write to: ${filePath}`);
        

        try {
            fs.writeFileSync(filePath, JSON.stringify(serialized));
            console.log("Write operation completed.");
        } catch (err) {
            console.error("Write failed:", err);
        }

        process.exit(0);
    } catch (error) {
        console.error("--- FATAL ERROR ---");
        console.error(error.stack);
        process.exit(1);
    }
}

precompute();