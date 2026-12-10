const db=require("../config/db");
module.exports=async(req,res,next)=>{
  try{
    const employeeId=Number(req.params.employeeId);if(!Number.isSafeInteger(employeeId)||employeeId<=0)return res.status(400).json({message:"Invalid employee id."});
    const [rows]=await db.promise().query("SELECT e.user_id FROM employees e WHERE e.id=? LIMIT 1",[employeeId]);if(!rows[0])return res.status(404).json({message:"Employee not found."});
    if(req.user.role==="manager"||req.user.can_manage_attendance===true||Number(rows[0].user_id)===Number(req.user.id))return next();
    if(req.user.role==="department_manager"&&req.user.can_manage_team_attendance===true){const [reports]=await db.promise().query("SELECT 1 FROM user_reporting_relationships WHERE user_id=? AND reports_to_user_id=? LIMIT 1",[rows[0].user_id,req.user.id]);if(reports.length)return next()}
    return res.status(403).json({message:"You do not have permission to access this employee's attendance."});
  }catch(error){console.error("Attendance access check failed:",error.code||"UNKNOWN");return res.status(500).json({message:"Unable to verify attendance access."})}
};
