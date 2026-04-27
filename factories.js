import * as THREE from "three";
import RAPIER from '@dimforge/rapier3d-compat';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ConvexGeometry } from "three/examples/jsm/geometries/ConvexGeometry.js";

const isServer = typeof window === 'undefined';

export function addHitbox(mesh, geometry, showHitboxes) {
    if (typeof window === 'undefined') return;
    
    const wire = new THREE.LineSegments(
        new THREE.WireframeGeometry(geometry),
        new THREE.LineBasicMaterial({ 
            color: 0x00ffff, 
            transparent: true, 
            opacity: 0.5,
            depthTest: false 
        })
    );
    
    wire.name = "hitbox";
    wire.visible = showHitboxes; 
    wire.raycast = () => null; 
    
    mesh.add(wire);
}

export function addBox(params) {
    const { 
        w, h, d, x, y, z, 
        world, scene, 
        mass = 1, color = 0x888888, 
        friction = 0.5, type = "fixed", 
        geometry: customGeometry,
        showHitboxes = true 
    } = params;

    const geometry = customGeometry || new THREE.BoxGeometry(w, h, d);
    const material = new THREE.MeshStandardMaterial({ color });

    if (type === "fixed") {
        material.map = createCheckerboard();
    }

    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    scene.add(mesh);

    let bodyDesc;
    if (type === "dynamic") {
        bodyDesc = RAPIER.RigidBodyDesc.dynamic();
    } else if (type === "kinematic") {
        bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased();
    } else {
        bodyDesc = RAPIER.RigidBodyDesc.fixed();
    }

    const body = world.createRigidBody(bodyDesc.setTranslation(x, y, z));
    const colliderDesc = RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setFriction(friction);

    if (type === "dynamic" && mass > 0) {
        colliderDesc.setDensity(mass);
    }

    const collider = world.createCollider(colliderDesc, body);
    addHitbox(mesh, geometry, showHitboxes);

    return { mesh, body, collider, type, initialY: y };
}

export async function addShatteredBox(params) {
    const { 
        w, h, d, x, y, z, 
        world, scene, CSG, 
        divisions: providedDivisions = 3, 
        type = "dynamic",
        showHitboxes = false,
        editableObjects, 
        dynamicObjects 
    } = params;

    const isServer = typeof window === 'undefined';
    const divisions = params.divisions || 6;

    const cacheKey = getCacheKey(w, h, d, divisions);
    const cachedData = await loadFromCache(cacheKey);

    let shardGeometries;
    if (cachedData) {
        shardGeometries = cachedData.map(deserializeGeometry);
    } else {
        if (isServer) {
            throw new Error(`Cache missing for ${cacheKey}. Server cannot compute CSG.`);
        }

        const tempBox = addBox({
            w, h, d, x, y, z,
            world, scene, type: "fixed", showHitboxes
        });

        const shards = await shatterObject({
            mesh: tempBox.mesh,
            world, scene, CSG,
            divisions, type, showHitboxes
        });

        const serialized = shards
            .filter(shard => shard && shard.body) // Only keep valid shards
            .map(shard => {
                const geom = shard.mesh.geometry;
                geom.scale(0.98, 0.98, 0.98);
                const data = {
                    position: Array.from(geom.attributes.position.array),
                    normal: geom.attributes.normal ? Array.from(geom.attributes.normal.array) : null,
                    uv: geom.attributes.uv ? Array.from(geom.attributes.uv.array) : null,
                    index: geom.index ? Array.from(geom.index.array) : null,
                    meshPosition: [
                        shard.body.translation().x, 
                        shard.body.translation().y, 
                        shard.body.translation().z
                    ]
                };
                geom.dispose();
                shard.mesh.material.dispose();
                return data;
            });
        await saveToCache(cacheKey, serialized);

        shardGeometries = shards.map(shard => ({
            geometry: shard.mesh.geometry.clone(),
            meshPosition: shard.mesh.position.toArray()
        }));

        scene.remove(tempBox.mesh);
        tempBox.mesh.geometry.dispose();
        world.removeRigidBody(tempBox.body);
    }

    const shards = [];
    for (const data of shardGeometries) {
        const { geometry, meshPosition } = data;
        const shard = _createShardFromGeometry({
            geometry: geometry,
            material: !isServer ? new THREE.MeshStandardMaterial({ color: 0x888888 }) : null,
            world, scene, type, showHitboxes,
            meshPosition: meshPosition
        });
        shards.push(shard);
    }

    shards.forEach(shard => {
        if (editableObjects) editableObjects.push(shard);
        if (dynamicObjects) dynamicObjects.push(shard);
    });

    return shards;
}

export async function shatterObject(params) {
    const {
        mesh,
        world,
        scene,
        divisions = 3,
        type = "dynamic",
        showHitboxes = false
    } = params;

    mesh.updateMatrixWorld();

    const bbox = new THREE.Box3().setFromObject(mesh);
    const size = new THREE.Vector3();
    bbox.getSize(size);

    const localToWorld = mesh.matrixWorld.clone();
    const worldToLocal = mesh.matrixWorld.clone().invert();

    const numSeeds = Math.pow(divisions, 3);
    const seeds = [];
    for (let i = 0; i < numSeeds; i++) {
        const worldSeed = new THREE.Vector3(
            bbox.min.x + Math.random() * size.x,
            bbox.min.y + Math.random() * size.y,
            bbox.min.z + Math.random() * size.z
        );
        seeds.push(worldSeed.applyMatrix4(worldToLocal));
    }

    const samplesPerAxis = Math.max(6, divisions * 4);
    const step = new THREE.Vector3(
        size.x / samplesPerAxis,
        size.y / samplesPerAxis,
        size.z / samplesPerAxis
    );

    const pointsPerSeed = Array.from({ length: numSeeds }, () => []);

    for (let x = 0; x <= samplesPerAxis; x++) {
        for (let y = 0; y <= samplesPerAxis; y++) {
            for (let z = 0; z <= samplesPerAxis; z++) {
                const worldPoint = new THREE.Vector3(
                    bbox.min.x + x * step.x,
                    bbox.min.y + y * step.y,
                    bbox.min.z + z * step.z
                );
                const localPoint = worldPoint.applyMatrix4(worldToLocal);
                let closest = 0;
                let minDist = Infinity;
                for (let i = 0; i < seeds.length; i++) {
                    const d = localPoint.distanceToSquared(seeds[i]);
                    if (d < minDist) {
                        minDist = d;
                        closest = i;
                    }
                }
                pointsPerSeed[closest].push(localPoint.clone());
            }
        }
    }

    const shards = [];
    for (let i = 0; i < pointsPerSeed.length; i++) {
        const points = pointsPerSeed[i];
        if (points.length < 10) continue;

        try {
            const centroid = new THREE.Vector3();
            for (const p of points) centroid.add(p);
            centroid.divideScalar(points.length);

            const centeredPoints = points.map(p => p.clone().sub(centroid));
            const geom = new ConvexGeometry(centeredPoints);
            geom.computeVertexNormals();

            const worldPos = centroid.clone().applyMatrix4(localToWorld);

            const shard = _createShardFromGeometry({
                geometry: geom,
                material: mesh.material,
                world,
                scene,
                type,
                showHitboxes,
                meshPosition: worldPos.toArray()
            });

            if (shard) shards.push(shard);
        } catch (e) {
            console.warn(e);
        }
    }
    return shards;
}

function _createShardFromGeometry({
    geometry,
    material,
    world,
    scene,
    type = "dynamic",
    showHitboxes,
    meshPosition,
    parentBody
}) {
    if (!geometry?.attributes?.position) return null;

    const isNode = typeof window === "undefined";
    const pos = meshPosition ? new THREE.Vector3().fromArray(meshPosition) : new THREE.Vector3();

    if (isNode) {
        return {
            mesh: {
                geometry,
                position: pos
            },
            body: null,
            isShard: true
        };
    }

    if (!world) return null;

    const body = parentBody || world.createRigidBody(
        type === "dynamic"
            ? RAPIER.RigidBodyDesc.dynamic()
            : RAPIER.RigidBodyDesc.fixed()
    );

    body.setTranslation(pos.x, pos.y, pos.z);

    const vertices = geometry.attributes.position.array;
    const colliderDesc = RAPIER.ColliderDesc.convexHull(new Float32Array(vertices));

    if (colliderDesc) {
        world.createCollider(colliderDesc, body);
    }

    let mesh = null;
    if (scene) {
        mesh = new THREE.Mesh(geometry, material?.clone?.() || material);
        mesh.position.copy(pos);
        scene.add(mesh);
    }

    return {
        mesh,
        body,
        isShard: true
    };
}

function deserializeGeometry(data) {
    const geometry = new THREE.BufferGeometry();
    if (data.position) geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.position, 3));
    if (data.normal) geometry.setAttribute('normal', new THREE.Float32BufferAttribute(data.normal, 3));
    if (data.uv) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(data.uv, 2));
    if (data.index) geometry.setIndex(data.index);
    if (data.boundingBox) {
        geometry.boundingBox = new THREE.Box3(
            new THREE.Vector3(...data.boundingBox.min),
            new THREE.Vector3(...data.boundingBox.max)
        );
    }
    return { geometry, meshPosition: data.meshPosition || [0, 0, 0] };
}

function getCacheKey(w, h, d, divisions) {
    return `shattered_${w}_${h}_${d}_${divisions}`;
}

async function loadFromCache(key) {
    const isServer = typeof window === 'undefined';
    
    if (isServer) {
        try {
            const fs = await import('fs');
            const path = await import('path');
            const filePath = path.join(process.cwd(), 'cache', `${key}.json`);
            
            if (fs.existsSync(filePath)) {
                const data = fs.readFileSync(filePath, 'utf8');
                return JSON.parse(data);
            }
        } catch (e) {
            console.error(`[Cache] Server load error for ${key}:`, e);
        }
    } else {
        try {
            const response = await fetch(`/cache/${key}.json`);
            if (response.ok) {
                return await response.json();
            }
        } catch (e) {
            console.warn(`[Cache] Client load error for ${key}:`, e);
        }
    }
    return null;
}

async function saveToCache(key, data) {
    const isServer = typeof window === 'undefined';

    if (isServer) {
        try {
            const fs = await import('fs');
            const path = await import('path');
            const dirPath = path.join(process.cwd(), 'cache');
            const filePath = path.join(dirPath, `${key}.json`);

            if (!fs.existsSync(dirPath)) {
                fs.mkdirSync(dirPath, { recursive: true });
            }

            fs.writeFileSync(filePath, JSON.stringify(data));
        } catch (e) {
            console.error(`[Cache] Server save error for ${key}:`, e);
        }
    } else {
        try {
            const response = await fetch('/save-cache', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ key, data })
            });
        } catch (e) {
            console.error(`[Cache] Client save error for ${key}:`, e);
        }
    }
}