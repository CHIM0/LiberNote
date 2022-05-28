import React, {Component} from "react";
class Button extends Component {
    render () {
        return (
        <div className="libernote-button" onClick={this.handleClick}>
        </div>
        );
    }
    handleClick(){
        console.log("click");
    }
}
export default Button;
