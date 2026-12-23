// "Vyzkoušet registraci a schválení": the manager plays both roles. Nothing here touches the roster.
const freshRehearsal = {revision:0, stage:"new"};
const rehearsalName = "Soukromý test";

async function rehearsal(env, actor, data) {
  const {response,state,notice} = transaction(env.DB, "IMMEDIATE", () => {
    const state = JSON.parse(getSetting(env.DB,"rehearsal") ?? JSON.stringify(freshRehearsal));
    if (!data) return {state};
    if (!(actor.manager ? ["approveRegistration","rejectRegistration","resetTrial"] : ["register"]).includes(data.action) ||
        (!actor.manager && ("email" in data || "id" in data))) return {response:forbidden()};
    if (data.action === "register" && state.stage !== "new") return {state};
    if (data.revision !== state.revision) return {response:stale()};
    const deciding = ["approveRegistration","rejectRegistration"].includes(data.action);
    if (deciding && (state.stage !== "pending" || state.id !== data.id)) return {response:stale()};
    const next = {revision:state.revision+1, stage:"new"};
    if (data.action === "register") Object.assign(next,{stage:"pending",id:crypto.randomUUID()});
    if (data.action === "approveRegistration") next.stage = "approved";
    setSetting(env.DB,"rehearsal",JSON.stringify(next));
    return {state:next, notice:next.stage === "new" ? null : {id:next.id ?? state.id, approved:next.stage === "approved",
      to:[actor.email], replyTo:actor.email}};
  });
  if (response) return response;
  const notification = notice ? await notifyRegistration(env,notice,true) : undefined;
  return reply({trial:true, revision:state.revision, notification, registration:state.stage,
    ...(actor.manager ? {registrations:state.stage === "pending" ? [{id:state.id,name:rehearsalName}] : []} : {})});
}
