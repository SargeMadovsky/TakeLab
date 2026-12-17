using System;
using System.Linq;
using UnityEngine;
using UnityEditor;
public static class TakeCheck {
 public static void Check() {
   string path="Assets/Take.fbx";
   var go=AssetDatabase.LoadAssetAtPath<GameObject>(path);
   var clip=AssetDatabase.LoadAllAssetsAtPath(path).OfType<AnimationClip>().First(c=>!c.name.StartsWith("__preview__"));
   var rig=UnityEngine.Object.Instantiate(go);
   var hand=rig.GetComponentsInChildren<Transform>().First(t=>t.name=="LeftHand");
   clip.SampleAnimation(rig,0);
   Vector3 p=hand.position;
   clip.SampleAnimation(rig,1.4f);
   float d=Vector3.Distance(hand.position,p);
   Debug.Log($"TAKELAB Generic fps={clip.frameRate} length={clip.length} handDelta={d}");
   if(clip.frameRate!=30 || Math.Abs(clip.length-3)>.001 || !(d>.1)) throw new Exception("Generic FBX check failed");
   var importer=(ModelImporter)AssetImporter.GetAtPath(path);
   importer.animationType=ModelImporterAnimationType.Human;
   importer.avatarSetup=ModelImporterAvatarSetup.CreateFromThisModel;
   importer.SaveAndReimport();
   var avatar=AssetDatabase.LoadAllAssetsAtPath(path).OfType<Avatar>().First();
   Debug.Log($"TAKELAB Humanoid valid={avatar.isValid} human={avatar.isHuman}");
   if(!avatar.isValid||!avatar.isHuman) throw new Exception("Humanoid Avatar failed");
 }
}
