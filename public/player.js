import * as THREE from "three";
import * as RAPIER from "rapier";
//import * as Factories from '/factories.js';

const _moveVec = new THREE.Vector3();
const _rapierMoveVec = { x: 0, y: 0, z: 0 };
const _lookEuler = new THREE.Euler(0, 0, 0, "YXZ");
const _unitY = new THREE.Vector3(0, 1, 0);

export class Player {
    constructor(scene, world, params) {
        this.scene = scene;
        this.world = world;

        this.width = 1;
        this.height = 2;
        this.eyeHeight = 0.8;

        this.yaw = 0;
        this.pitch = 0;
        this.sensitivity = params.sensitivity || 0.002;
        this.moveSpeed = 10.0;
        this.jumpVelocity = 0.33;
        this.gravity =  params.gravity;
        this.verticalVelocity = 0;
        this.isGrounded = false;
        this.jumpKeyPressed = false;

        this.head = new THREE.Object3D();
        this.scene.add(this.head);

        const data = createPlayer({
            scene: this.scene,
            world: this.world,
            x: params.x, y: params.y, z: params.z,
            w: this.width, h: this.height, d: this.width
        });

        this.mesh = data.mesh;
        this.body = data.body;
        this.collider = data.collider;
        this.controller = data.controller;
    }

    checkGrounded() {
        const pos = this.body.translation();
        const rayOrigin = { x: pos.x, y: pos.y, z: pos.z };
        const rayDir = { x: 0, y: -1, z: 0 };
        const ray = new RAPIER.Ray(rayOrigin, rayDir);
        const maxToi = (this.height / 2) + 0.1;

        const hit = this.world.castRay(
            ray, 
            maxToi, 
            true, 
            null, 
            null, 
            this.collider, 
            this.body
        );

        return hit !== null;
    }

    updateHead() {
        this.head.position.copy(this.mesh.position);
        this.head.position.y += this.eyeHeight;
        this.head.rotation.set(this.pitch, this.yaw, 0, "YXZ");
        return this.head;
    }

    updateInput(keys, deltaTime) {
        let inputX = 0;
        let inputZ = 0;
        if (keys["w"]) inputZ -= 1;
        if (keys["s"]) inputZ += 1;
        if (keys["a"]) inputX -= 1;
        if (keys["d"]) inputX += 1;

        _moveVec.set(inputX, 0, inputZ);
        _moveVec.applyAxisAngle(_unitY, this.yaw);
        
        if (_moveVec.lengthSq() > 0) {
            _moveVec.normalize().multiplyScalar(this.moveSpeed * deltaTime);
        }

        if (keys["space"] || keys[" "]) {
            if (this.isGrounded && !this.jumpKeyPressed) {
                this.verticalVelocity = this.jumpVelocity;
                this.isGrounded = false;
                this.jumpKeyPressed = true;
            }
        } else {
            this.jumpKeyPressed = false;
        }
    }

    updatePhysics(deltaTime, camera, firstPerson) {
        if (deltaTime <= 0) return;
        if (this.isGrounded && this.verticalVelocity < 0) {
            this.verticalVelocity = +0.001;
        } else {
            this.verticalVelocity += this.gravity * deltaTime;
        }

        _rapierMoveVec.x = _moveVec.x;
        _rapierMoveVec.y = this.verticalVelocity;
        _rapierMoveVec.z = _moveVec.z;


        this.controller.computeColliderMovement(
            this.collider, 
            _rapierMoveVec,
            null,
            null,
            (collider) => true
        );

        this.isGrounded = this.controller.computedGrounded();
        const corrected = this.controller.computedMovement();

        const currentPos = this.body.translation();
        this.body.setNextKinematicTranslation({
            x: currentPos.x + corrected.x,
            y: currentPos.y + corrected.y,
            z: currentPos.z + corrected.z
        });

        const finalPos = this.body.translation();
        this.mesh.position.set(finalPos.x, finalPos.y, finalPos.z);
        
        this.updateHead();
        this.updateCamera(camera, firstPerson);
    }

    updateCamera(camera, firstPerson) {
        this.mesh.visible = !firstPerson;
        const pos = this.mesh.position;
        _lookEuler.set(this.pitch, this.yaw, 0);

        if (firstPerson) {
            camera.position.copy(this.head.position);
            camera.quaternion.setFromEuler(_lookEuler);
        } else {
            const offset = new THREE.Vector3(0, 3, 8).applyQuaternion(new THREE.Quaternion().setFromEuler(_lookEuler));
            camera.position.copy(pos).add(offset);
            camera.lookAt(pos.x, pos.y + 1, pos.z);
        }
    }

    handleMouseMove(moveX, moveY) {
        this.yaw -= moveX * this.sensitivity;
        this.pitch -= moveY * this.sensitivity;
        this.pitch = Math.max(-Math.PI / 2.1, Math.min(Math.PI / 2.1, this.pitch));
    }
}

function createPlayer(params) {
    const { 
        scene, world, x, y, z, 
        w = 1, h = 2, d = 1
    } = params;

    const group = new THREE.Group();
    const geometry = new THREE.CapsuleGeometry((w / 2), h - w, 8, 8);
    const material = new THREE.MeshStandardMaterial({ color: 0xff8800 });
    const mesh = new THREE.Mesh(geometry, material);
    group.add(mesh);
    scene.add(group);

    const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y, z);
    const body = world.createRigidBody(bodyDesc);
    body.setEnabledRotations(false, false, false, true); 

    const colliderDesc = RAPIER.ColliderDesc.capsule((h - w) / 2, (w / 2)).setFriction(0.0).setRestitution(0.0);
    colliderDesc.setCollisionGroups(0x00010001);
    const collider = world.createCollider(colliderDesc, body);

    const controller = world.createCharacterController(0.01);
    controller.enableAutostep(0.5, 0.2, true);
    controller.enableSnapToGround(0.2);
    controller.setApplyImpulsesToDynamicBodies(true);
    controller.setMaxSlopeClimbAngle(45 * Math.PI / 180);
    controller.setMinSlopeSlideAngle(30 * Math.PI / 180);

    return { mesh: group, body, collider, controller };
}