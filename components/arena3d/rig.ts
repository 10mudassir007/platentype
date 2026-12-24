import {
  Matrix4,
  Quaternion,
  Vector3,
  type Bone,
  type Object3D,
} from "three";

import type { Pose, Vec3 } from "./poses";

const RAD = Math.PI / 180;
const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);

type Side = "L" | "R";

interface Joint {
  bone: Bone;
  restQuat: Quaternion;
  restPos: Vector3;
  /** Solved this frame: rotation away from rest, in fighter space. */
  delta: Quaternion;
  pos: Vector3;
}

interface Limb {
  upper: Joint;
  lower: Joint;
  end: Joint;
  upperLength: number;
  lowerLength: number;
  restUpper: Quaternion;
  restLower: Quaternion;
  restUpperDir: Vector3;
}

const matrix = new Matrix4();
const a = new Vector3();
const b = new Vector3();
const c = new Vector3();

/** Orthonormal frame from a bone direction and its hinge axis. */
function frame(direction: Vector3, hinge: Vector3, out: Quaternion) {
  const y = a.copy(direction).normalize();
  const x = b.copy(hinge).addScaledVector(y, -hinge.dot(y)).normalize();
  const z = c.crossVectors(x, y);
  matrix.makeBasis(x, y, z);
  return out.setFromRotationMatrix(matrix);
}

/**
 * Drives the exported skeleton from a Pose. Every joint is solved in fighter
 * space as "rotation away from the rest pose", then written back as local
 * rotations, so nothing depends on how the exporter rolled its bones.
 */
export class FighterRig {
  private joints = new Map<string, Joint>();
  private limbs: Record<"armL" | "armR" | "legL" | "legR", Limb>;
  private hipsParentInverse = new Matrix4();
  private q0 = new Quaternion();
  private q1 = new Quaternion();
  private q2 = new Quaternion();
  private chestQ = new Quaternion();
  private v0 = new Vector3();
  private v1 = new Vector3();
  private v2 = new Vector3();
  private v3 = new Vector3();
  private v4 = new Vector3();

  constructor(root: Object3D) {
    root.updateMatrixWorld(true);
    const inverse = new Matrix4().copy(root.matrixWorld).invert();
    root.traverse((node) => {
      if (!(node as Bone).isBone) return;
      const world = new Matrix4().multiplyMatrices(inverse, node.matrixWorld);
      const restPos = new Vector3();
      const restQuat = new Quaternion();
      world.decompose(restPos, restQuat, new Vector3());
      this.joints.set(node.name, {
        bone: node as Bone,
        restQuat,
        restPos,
        delta: new Quaternion(),
        pos: restPos.clone(),
      });
    });
    const hipsParent = this.joint("hips").bone.parent!;
    this.hipsParentInverse
      .multiplyMatrices(inverse, hipsParent.matrixWorld)
      .invert();
    this.limbs = {
      armL: this.limb("upperArmL", "foreArmL", "handL", Z),
      armR: this.limb("upperArmR", "foreArmR", "handR", Z),
      legL: this.limb("thighL", "shinL", "footL", new Vector3(0, 0, -1)),
      legR: this.limb("thighR", "shinR", "footR", new Vector3(0, 0, -1)),
    };
  }

  private joint(name: string): Joint {
    const joint = this.joints.get(name);
    if (!joint) throw new Error(`fighter.glb is missing the ${name} bone`);
    return joint;
  }

  private limb(upper: string, lower: string, end: string, bend: Vector3): Limb {
    const u = this.joint(upper);
    const l = this.joint(lower);
    const e = this.joint(end);
    const upperDir = l.restPos.clone().sub(u.restPos);
    const lowerDir = e.restPos.clone().sub(l.restPos);
    return {
      upper: u,
      lower: l,
      end: e,
      upperLength: upperDir.length(),
      lowerLength: lowerDir.length(),
      restUpper: frame(upperDir, new Vector3().crossVectors(upperDir, bend), new Quaternion()).invert(),
      restLower: frame(lowerDir, new Vector3().crossVectors(lowerDir, bend), new Quaternion()).invert(),
      restUpperDir: upperDir.normalize(),
    };
  }

  /** Carry a joint along with its parent's solved rotation. */
  private follow(joint: Joint, parent: Joint) {
    joint.pos
      .copy(joint.restPos)
      .sub(parent.restPos)
      .applyQuaternion(parent.delta)
      .add(parent.pos);
  }

  private facing(yaw: number, pitch: number, lean: number, out: Quaternion) {
    out.setFromAxisAngle(Z, lean * RAD);
    out.multiply(this.q1.setFromAxisAngle(Y, (90 - yaw) * RAD));
    out.multiply(this.q1.setFromAxisAngle(X, pitch * RAD));
    return out;
  }

  private solveLimb(limb: Limb, target: Vec3, pole: Vec3, parent: Joint) {
    const { upper, lower, end } = limb;
    this.follow(upper, parent);
    const reach = this.v0.set(target[0], target[1], target[2]).sub(upper.pos);
    const total = limb.upperLength + limb.lowerLength;
    const distance = Math.min(Math.max(reach.length(), 0.12), total * 0.998);
    reach.normalize();

    const poleDir = this.v1
      .set(pole[0], pole[1], pole[2])
      .sub(upper.pos);
    poleDir.addScaledVector(reach, -poleDir.dot(reach));
    if (poleDir.lengthSq() < 1e-6) poleDir.set(0, -1, 0);
    poleDir.normalize();

    const cos =
      (limb.upperLength ** 2 + distance ** 2 - limb.lowerLength ** 2) /
      (2 * limb.upperLength * distance);
    const angle = Math.acos(Math.min(1, Math.max(-1, cos)));
    const upperDir = this.v2
      .copy(reach)
      .multiplyScalar(Math.cos(angle))
      .addScaledVector(poleDir, Math.sin(angle));
    lower.pos.copy(upper.pos).addScaledVector(upperDir, limb.upperLength);
    end.pos.copy(upper.pos).addScaledVector(reach, distance);
    const lowerDir = this.v3.copy(end.pos).sub(lower.pos).normalize();
    // The limb folds away from the pole, so the hinge is shared by both bones.
    const hinge = this.v4.crossVectors(poleDir, reach);

    frame(upperDir, hinge, upper.delta).multiply(limb.restUpper);
    frame(lowerDir, hinge, lower.delta).multiply(limb.restLower);

    // Keep some of the shoulder's twist out of the skin around the joint.
    const swing = this.q0.setFromUnitVectors(
      this.v1.copy(limb.restUpperDir).applyQuaternion(parent.delta),
      upperDir,
    );
    swing.multiply(parent.delta);
    upper.delta.slerp(swing, 0.45);
    return lowerDir;
  }

  private solveArm(side: Side, target: Vec3, pole: Vec3, roll: number) {
    const chest = this.joint("chest");
    const clavicle = this.joint(`clavicle${side}`);
    const limb = side === "L" ? this.limbs.armL : this.limbs.armR;
    this.follow(clavicle, chest);
    // The shoulder girdle reaches with the punch.
    const rest = this.v0
      .copy(limb.upper.restPos)
      .sub(clavicle.restPos)
      .applyQuaternion(chest.delta);
    const toHand = this.v1.set(target[0], target[1], target[2]).sub(clavicle.pos);
    const stretch = Math.min(1, Math.max(0, (toHand.length() - 0.34) / 0.26));
    this.q0.setFromUnitVectors(rest.normalize(), toHand.normalize());
    clavicle.delta
      .identity()
      .slerp(this.q0, 0.05 + 0.2 * stretch)
      .multiply(chest.delta);

    const direction = this.solveLimb(limb, target, pole, clavicle);
    const signed = (side === "L" ? 1 : -1) * roll * RAD;
    limb.end.delta
      .setFromAxisAngle(direction, signed)
      .multiply(limb.lower.delta);
    limb.lower.delta.premultiply(this.q0.setFromAxisAngle(direction, signed * 0.4));
  }

  private solveLeg(
    side: Side,
    target: Vec3,
    pole: Vec3,
    yaw: number,
    pitch: number,
  ) {
    const limb = side === "L" ? this.limbs.legL : this.limbs.legR;
    this.solveLimb(limb, target, pole, this.joint("hips"));
    const toeOut = side === "L" ? 16 : -16;
    this.facing(yaw + toeOut, pitch, 0, limb.end.delta);
    // Off the floor the foot points along the shin instead of the ground.
    const lift = Math.min(1, Math.max(0, (limb.end.pos.y - 0.24) / 0.3));
    if (lift > 0) {
      const pointed = this.q2
        .copy(limb.lower.delta)
        .multiply(this.q1.setFromAxisAngle(X, 48 * RAD));
      limb.end.delta.slerp(pointed, lift);
    }
  }

  apply(pose: Pose) {
    const hips = this.joint("hips");
    const spine = this.joint("spine");
    const chest = this.joint("chest");
    const neck = this.joint("neck");
    const head = this.joint("head");

    hips.pos.set(...(pose.hips as [number, number, number]));
    this.facing(pose.hipsYaw, pose.hipsPitch, pose.hipsRoll, hips.delta);
    this.facing(pose.chestYaw, pose.chestPitch, pose.chestRoll, this.chestQ);
    spine.delta.copy(hips.delta).slerp(this.chestQ, 0.5);
    chest.delta.copy(this.chestQ);
    this.follow(spine, hips);
    this.follow(chest, spine);
    this.facing(pose.headYaw, pose.headPitch, pose.chestRoll * 0.4, head.delta);
    neck.delta.copy(chest.delta).slerp(head.delta, 0.45);
    this.follow(neck, chest);
    this.follow(head, neck);

    this.solveArm("L", pose.leadHand, pose.leadElbow, pose.leadRoll);
    this.solveArm("R", pose.rearHand, pose.rearElbow, pose.rearRoll);
    this.solveLeg("L", pose.leadFoot, pose.leadKnee, pose.leadFootYaw, pose.leadFootPitch);
    this.solveLeg("R", pose.rearFoot, pose.rearKnee, pose.rearFootYaw, pose.rearFootPitch);

    for (const joint of this.joints.values()) {
      const parent = this.joints.get(joint.bone.parent?.name ?? "");
      this.q0.copy(joint.delta).multiply(joint.restQuat);
      if (parent) {
        this.q1.copy(parent.delta).multiply(parent.restQuat).invert();
        joint.bone.quaternion.copy(this.q1.multiply(this.q0));
      } else {
        // The hips are the only joint that also translates.
        this.q1.setFromRotationMatrix(this.hipsParentInverse);
        joint.bone.quaternion.copy(this.q1.multiply(this.q0));
        joint.bone.position.copy(joint.pos).applyMatrix4(this.hipsParentInverse);
      }
    }
  }

  /** Tip of a striking limb in fighter space. */
  tip(limb: "leadHand" | "rearHand" | "rearFoot", out: Vector3) {
    const joint = this.joint(
      limb === "leadHand" ? "handL" : limb === "rearHand" ? "handR" : "footR",
    );
    const [lower, reach] =
      limb === "rearFoot"
        ? [this.limbs.legR.lower, 0.1]
        : [limb === "leadHand" ? this.limbs.armL.lower : this.limbs.armR.lower, 0.11];
    return out
      .copy(joint.pos)
      .sub(lower.pos)
      .normalize()
      .multiplyScalar(reach)
      .add(joint.pos);
  }

  jointPosition(name: string, out: Vector3) {
    return out.copy(this.joint(name).pos);
  }
}
