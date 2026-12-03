// Planning-only createVoiceBinding and a TTS voice string cannot execute these
// operations. Keep the two capabilities independent of ordinary speech billing.
export function projectVoiceCapabilities(){
  return{
    voiceDesign:{supported:false,operation:'voice_design',outputKind:'designed-speech',executorConnected:false,rightsEvidenceBound:false,reason:'当前项目的音色设计尚未接通，尚无设计执行器和来源授权绑定。系统配音音色不代表已设计音色。'},
    voiceClone:{supported:false,operation:'voice_clone',outputKind:'cloned-speech',executorConnected:false,rightsEvidenceBound:false,sourceVersionBound:false,consentVerified:false,reason:'当前项目的声音克隆尚未接通，尚无克隆执行器、原音频版本及来源同意绑定。未获得来源授权时不能克隆。'}
  };
}
