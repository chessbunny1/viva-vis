import fs from 'fs';
import path from 'path';
import * as THREE from 'three';

export class MapManager {
    constructor(physicsEngine) {
        this.physics = physicsEngine;
        this.shards = new Map();
    }

    async initWorld() {
        const cacheDir = path.join(process.cwd(), 'cache');
        const cacheKey = "shattered_24_6_24_6"; 
        const filePath = path.join(cacheDir, `${cacheKey}.json`);

        if (!fs.existsSync(filePath)) {
            throw new Error(`Map cache not found at ${filePath}. Run precompute.js first.`);
        }

        const rawData = JSON.parse(fs.readFileSync(filePath, 'utf-8'));

        rawData.forEach((data, index) => {
            const id = `floor_shard_${index}`;

            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data.position), 3));
            
            if (data.normal) {
                geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(data.normal), 3));
            }
            if (data.index) {
                geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(data.index), 1));
            }

            this.physics.creationQueue.push({
                type: 'shard',
                id: id,
                position: { 
                    x: data.meshPosition[0], 
                    y: data.meshPosition[1], 
                    z: data.meshPosition[2] 
                },
                velocity: { x: 0, y: 0, z: 0 },
                rotation: { x: 0, y: 0, z: 0, w: 1 },
                geometry: geometry
            });

            this.shards.set(id, { id, geometry }); 
        });
                
        console.log(`[Server] Initialized ${rawData.length} shards from cache`);
    }

    getInitialState() {
        const state = {};
        this.shards.forEach((_, id) => {
            const trackedObj = this.physics.dynamicObjects.get(id);
            if (trackedObj?.body) {
                const pos = trackedObj.body.translation();
                const rot = trackedObj.body.rotation();
                state[id] = {
                    id,
                    x: pos.x, y: pos.y, z: pos.z,
                    rx: rot.x, ry: rot.y, rz: rot.z, rw: rot.w
                };
            }
        });
        return state;
    }
}
